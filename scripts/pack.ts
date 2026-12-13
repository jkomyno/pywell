// Use the public exports from a fresh install, outside the workspace's module resolution.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { $ } from 'bun'
import { version } from '../packages/pywell/package.json'
import { devDependencies, packageManager } from '../package.json'

const cwd = await mkdtemp(join(tmpdir(), 'pywell-consumer-'))
const write = (name: string, contents: string) => writeFile(join(cwd, name), contents)
try {
  await $`pnpm -C packages/pywell pack --pack-destination ${cwd}`.quiet()
  const files = (await $`tar -tzf ${join(cwd, `pywell-${version}.tgz`)}`.text()).trim().split('\n')
  for (const name of ['package.json', 'LICENSE', 'README.md', 'dist/runtime.py']) {
    assert.ok(files.includes('package/' + name), 'Missing ' + name)
  }
  for (const file of files) {
    assert.match(file, /^package\/(?:package\.json|LICENSE|README\.md|dist\/(?:runtime\.py|[\w/-]+\.(?:js|d\.ts)))$/)
  }
  await write(
    'package.json',
    JSON.stringify({
      name: 'pywell-consumer',
      private: true,
      type: 'module',
      packageManager,
      dependencies: {
        pywell: `file:./pywell-${version}.tgz`,
        vite: devDependencies.vite,
        typescript: devDependencies.typescript,
      },
    }),
  )
  await write('index.html', '<script type="module" src="/main.ts"></script><pre id="result">Loading</pre>')
  await write(
    'vite.config.js',
    `export default { worker: { format: 'es' }, optimizeDeps: { exclude: ['pywell','ty_wasm'] } }`,
  )
  await write(
    'main.ts',
    `
    import {createAnalyzer} from 'pywell/analysis'
    import {createPythonSession} from 'pywell'

    async function check() {
      const analyzer=createAnalyzer({previewStubs:true})
      let text=''
      const session=createPythonSession({onOutput(event){text+=event.text}})
      try {
        const source='x = [1, 2, 3]'
        await session.run(source)
        await session.run("print(sum(x))")
        const preview='import torch\\nt = torch.tensor([1.0])'
        return [text.trim(),await analyzer.hover(source,0),await analyzer.hover(preview,preview.indexOf('t = '))].join(' ')
      } finally {
        session.close()
        analyzer.close()
      }
    }
    check().catch(String).then(result=>document.querySelector('#result')!.textContent=result)
  `,
  )
  await $`pnpm install --ignore-scripts`.cwd(cwd)
  // The default factories use relative URLs. Check the entry points for host-provided workers, too.
  await $`node --input-type=module -e ${`
    import { accessSync } from 'node:fs'
    for (const id of ['pywell/worker', 'pywell/analysis-worker', 'pywell/service-worker', 'pywell/package.json']) {
      accessSync(new URL(import.meta.resolve(id)))
    }
  `}`.cwd(cwd)
  await $`pnpm exec tsc --ignoreConfig --target esnext --module esnext --moduleResolution bundler --strict --noEmit main.ts`.cwd(
    cwd,
  )
  await $`pnpm exec vite build`.cwd(cwd)
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/' || path.startsWith('/assets/'))
        return new Response(Bun.file(join(cwd, 'dist', path === '/' ? 'index.html' : path)))
      return new Response(null, { status: 404 })
    },
  })
  try {
    await using view = new Bun.WebView({ backend: 'chrome' })
    await view.navigate(server.url.href)
    for (let i = 0; i < 600; i++) {
      if (await view.evaluate("document.querySelector('#result').textContent !== 'Loading'")) break
      await Bun.sleep(100)
    }
    assert.equal(await view.evaluate("document.querySelector('#result').textContent"), '6 list[int] Tensor')
    console.log('Verified packed SDK, declarations, worker URLs, type inference and preview stubs')
  } finally {
    server.stop(true)
  }
} finally {
  await rm(cwd, { recursive: true, force: true })
}
