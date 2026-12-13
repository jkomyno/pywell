import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { defaultTorch } from '../../src/distribution.js'
import { serveOffline, type OfflineOptions } from '../../src/service-worker.js'

const scope = 'https://example.org/play/'
const index = 'https://cdn.jsdelivr.net/pyodide/v314.0.2/full/'
const numpy = index + 'numpy-2.4.3-cp314-cp314-pyemscripten_2026_0_wasm32.whl'
const lock = await readFile(new URL('../../node_modules/pyodide/pyodide-lock.json', import.meta.url), 'utf8')
const build: OfflineOptions = {
  version: 'b',
  shell: { './': 'sha256-page' },
  assets: { 'assets/worker.js': 'sha256-w' },
}
const appCache = `pywell ${scope} app b`
const packageCache = `pywell ${scope} packages ${index} ${defaultTorch}`

let stores: Map<string, Map<string, Response>>
let network: ReturnType<typeof vi.fn<(request: Request, init?: RequestInit) => Promise<Response>>>
let listeners: Map<string, (event: unknown) => void>
const claim = vi.fn(async () => {})

function start(options: OfflineOptions = build) {
  listeners = new Map()
  vi.stubGlobal('self', {
    location: { href: scope + 'sw.js' },
    registration: { scope },
    clients: { claim },
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
  })
  serveOffline(options)
}

async function dispatch(type: string, fields: object = {}) {
  let response: Promise<Response> | undefined
  const pending: Array<Promise<unknown>> = []
  listeners.get(type)?.({
    ...fields,
    respondWith: (value: Promise<Response>) => (response = value),
    waitUntil: (value: Promise<unknown>) => pending.push(value),
  })
  try {
    return await response
  } finally {
    await Promise.all(pending)
  }
}

function request(url: string, { mode, ...init }: RequestInit = {}) {
  const value = new Request(url, init)
  // Scripts cannot construct navigation requests.
  if (mode) Object.defineProperty(value, 'mode', { value: mode })
  return dispatch('fetch', { request: value })
}

const stored = (name: string) => [...(stores.get(name)?.keys() ?? [])]

beforeEach(() => {
  stores = new Map()
  claim.mockClear()
  network = vi.fn(async (value: Request) => new Response(value.url.endsWith('lock.json') ? lock : 'network'))
  vi.stubGlobal('fetch', network)
  vi.stubGlobal('caches', {
    async open(name: string) {
      const store = stores.get(name) ?? new Map<string, Response>()
      stores.set(name, store)
      return {
        match: async (url: string) => store.get(url)?.clone(),
        put: async (url: string, response: Response) => void store.set(url, response),
        async addAll(requests: Request[]) {
          for (const item of requests) store.set(item.url, await fetch(item))
        },
      }
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  })
  start()
})
afterEach(() => vi.unstubAllGlobals())

describe('offline service worker', () => {
  it('installs only the page and removes only its own stale caches', async () => {
    const kept = ['other', `pywell ${scope}nested/ app a`, 'pywell https://example.org/ app a', packageCache]
    for (const name of [...kept, `pywell ${scope} app a`, `pywell ${scope} packages old`]) stores.set(name, new Map())
    await dispatch('install')
    expect(network.mock.calls.map(([{ url, integrity }]) => [url, integrity])).toEqual([[scope, 'sha256-page']])
    await dispatch('activate')
    expect([...stores.keys()].sort()).toEqual([...kept, appCache].sort())
    expect(claim).toHaveBeenCalledOnce()
  })

  it('stores build files, the runtime and indexed wheels on first use', async () => {
    const worker = scope + 'assets/worker.js'
    const urls = [worker, index + 'pyodide.mjs', numpy, defaultTorch]
    for (const url of urls) expect(await (await request(url))?.text()).toBe('network')
    expect(stored(appCache)).toEqual([worker])
    expect(stored(packageCache)).toEqual([index + 'pyodide.mjs', index + 'pyodide-lock.json', numpy, defaultTorch])
    start()
    network.mockRejectedValue(new TypeError('offline'))
    for (const url of urls) expect(await (await request(url))?.text()).toBe('network')
  })

  it('leaves every other request alone', async () => {
    for (const url of [scope + 'api', scope + 'assets/worker.js?x', 'https://pypi.org/simple/', defaultTorch + '?x']) {
      expect(await request(url)).toBeUndefined()
    }
    expect(await request(scope + 'assets/worker.js', { method: 'POST' })).toBeUndefined()
    expect(await request(numpy, { headers: { Range: 'bytes=0-1' } })).toBeUndefined()
    expect(await request(scope + 'other', { mode: 'navigate' })).toBeUndefined()
    // This URL has the index's prefix, but the index does not name it.
    expect(await (await request(index + 'unknown.whl'))?.text()).toBe('network')
    expect(stored(packageCache)).toEqual([index + 'pyodide-lock.json'])
  })

  it('passes on failed or mismatched responses without storing them', async () => {
    network.mockResolvedValueOnce(new Response('missing', { status: 404 }))
    expect((await request(index + 'pyodide.mjs'))?.status).toBe(404)
    network.mockRejectedValueOnce(new TypeError('integrity'))
    expect(await (await request(scope + 'assets/worker.js'))?.text()).toBe('network')
    expect(network.mock.calls.at(-2)?.[1]).toEqual({ integrity: 'sha256-w' })
    expect([...stored(appCache), ...stored(packageCache)]).toEqual([])
  })

  it("keeps Pyodide's wheel digest on the network request and retries a failed index", async () => {
    network.mockRejectedValueOnce(new TypeError('offline'))
    await request(numpy, { integrity: 'sha256-wheel' })
    expect(stored(packageCache)).toEqual([])
    await request(numpy, { integrity: 'sha256-wheel' })
    expect(network.mock.calls.at(-1)?.[0].integrity).toBe('sha256-wheel')
    expect(stored(packageCache)).toContain(numpy)
  })

  it('opens the stored page only when the network fails', async () => {
    await dispatch('install')
    network.mockResolvedValueOnce(new Response('newer build'))
    expect(await (await request(scope, { mode: 'navigate' }))?.text()).toBe('newer build')
    network.mockResolvedValueOnce(new Response('down', { status: 503 }))
    expect(await (await request(scope, { mode: 'navigate' }))?.text()).toBe('network')
    network.mockResolvedValueOnce(new Response('gone', { status: 404 }))
    expect((await request(scope, { mode: 'navigate' }))?.status).toBe(404)
    network.mockRejectedValue(new TypeError('offline'))
    expect(await (await request(scope + '?from=link#top', { mode: 'navigate' }))?.text()).toBe('network')
  })

  it('uses the same mirrors as the session', async () => {
    const torchURL = '/wheels/torch.whl'
    start({ version: 'b', indexURL: '/pyodide', torchURL })
    const mirror = 'https://example.org/pyodide/'
    for (const url of [mirror + numpy.slice(index.length), 'https://example.org' + torchURL]) await request(url)
    expect(await request(numpy)).toBeUndefined()
    expect(await request(defaultTorch)).toBeUndefined()
    expect(stored(`pywell ${scope} packages ${mirror} https://example.org${torchURL}`)).toHaveLength(3)
  })
})
