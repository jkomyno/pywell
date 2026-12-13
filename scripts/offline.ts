// Run Python in the production playground, then relaunch Chrome without a server or network and run it again.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultTorch } from '../packages/pywell/src/distribution.js'

const dist = join(import.meta.dir, '../apps/playground/dist')
const directory = await mkdtemp(join(tmpdir(), 'pywell-offline-'))
const index = 'https://cdn.jsdelivr.net/pyodide/v314.0.2/full/'
const source = 'import torch\nvalue = torch.ones(2, 3).sum()\nprint(value.item())'
const requested: string[] = []
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname
    requested.push(path)
    const file = Bun.file(join(dist, path === '/' ? 'index.html' : path))
    return (await file.exists())
      ? new Response(file, { headers: { 'Cache-Control': 'no-store' } })
      : new Response(null, { status: 404 })
  },
})
const { href } = server.url

async function visit(argv: string[], check: (view: Bun.WebView, wait: Wait) => Promise<void>) {
  try {
    await using view = new Bun.WebView({
      backend: { type: 'chrome', url: false, argv },
      dataStore: { directory },
      width: 1280,
      height: 850,
    })
    await view.navigate(href)
    await check(view, async (condition, timeout = 15_000) => {
      const end = Date.now() + timeout
      while (Date.now() < end) {
        if (await view.evaluate(condition)) return
        await Bun.sleep(100)
      }
      throw new Error(
        `Timed out waiting for ${condition}. ${await view.evaluate('document.body.innerText.slice(-1000)')}`,
      )
    })
  } finally {
    // The next visit needs its own process to read the profile from disk. Let this one exit first.
    Bun.WebView.closeAll()
    await Bun.sleep(2000)
  }
}
type Wait = (condition: string, timeout?: number) => Promise<void>

async function run(view: Bun.WebView, wait: Wait) {
  await view.click('#run')
  await wait("['success','error'].includes(document.getElementById('status').dataset.state)", 130_000)
  return {
    state: await view.evaluate('document.getElementById("status").dataset.state'),
    output: await view.evaluate<string>('document.getElementById("output").innerText'),
  }
}

async function exercise(view: Bun.WebView, wait: Wait) {
  await wait("document.querySelector('.cm-content')?.textContent.includes('celsius')")
  await view.evaluate(`(()=>{
    document.querySelector('.cm-content').focus()
    document.execCommand('selectAll')
    document.execCommand('insertText',false,${JSON.stringify(source)})
  })()`)
  await wait("document.querySelector('.cm-content').textContent.includes('torch.ones')")
  const { state, output } = await run(view, wait)
  assert.equal(state, 'success', output)
  assert.match(output, /^6\.0\s*$/)
  await wait("document.querySelector('#checks').dataset.state==='ready'", 60_000)
}

const cached = (view: Bun.WebView) =>
  view.evaluate<Record<string, string[]>>(`(async()=>{
    const result={}
    for (const name of await caches.keys()) result[name]=(await (await caches.open(name)).keys()).map(x=>x.url)
    return result
  })()`)
const lazy = /worker|ty_wasm|runtime|stubs/

try {
  await visit([], async (view, wait) => {
    await wait('Boolean(navigator.serviceWorker.controller)')
    const [[name, shell], ...rest] = Object.entries(await cached(view))
    assert.deepEqual(rest, [])
    assert.ok(name.startsWith(`pywell ${href} app `))
    assert.equal(shell.filter((url) => url.endsWith('.woff2')).length, 2)
    assert.ok(shell.includes(href) && shell.some((url) => url.endsWith('.css')))
    assert.deepEqual(
      [...shell, ...requested].filter((url) => lazy.test(url)),
      [],
    )
    console.log(`Verified that a visit stores ${shell.length} page files and no Python, ty or wheels`)

    await exercise(view, wait)
    let urls: string[] = []
    const expected = [index + 'pyodide.asm.wasm', index + 'python_stdlib.zip', defaultTorch]
    // Storing continues after the page has its response.
    for (let i = 0; i < 100 && !expected.every((url) => urls.includes(url)); i++) {
      await Bun.sleep(100)
      urls = Object.values(await cached(view)).flat()
    }
    for (const url of expected) assert.ok(urls.includes(url), `Missing ${url}`)
    assert.deepEqual(
      urls.filter((url) => ![href, index].some((prefix) => url.startsWith(prefix)) && url !== defaultTorch),
      [],
    )
    assert.ok(urls.some((url) => url.includes('ty_wasm')))
    console.log(`Verified ${urls.length} stored files after a Torch run and a type check`)
    // Leave Cache Storage as the only copy.
    await view.cdp('Network.clearBrowserCache')
  })

  await server.stop(true)
  await visit(['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'], async (view, wait) => {
    for (const url of [href + 'ty-LICENSE.txt', index + 'pyodide.js']) {
      assert.equal(await view.evaluate(`fetch(${JSON.stringify(url)}).then(()=>'online',()=>'offline')`), 'offline')
    }
    await exercise(view, wait)
    console.log('Verified the page, Torch and type checks in a new browser process without a network')

    await view.evaluate(`(async()=>{
      for (const name of await caches.keys()) {
        const cache=await caches.open(name)
        for (const {url} of await cache.keys()) if (/\\/numpy-[^/]*\\.whl$/.test(url)) await cache.put(url,new Response('tampered'))
      }
      document.getElementById('reset').click()
    })()`)
    const { state, output } = await run(view, wait)
    assert.equal(state, 'error', output)
    console.log('Verified that Pyodide rejects a stored wheel with the wrong SHA-256')
  })
} finally {
  await server.stop(true)
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
