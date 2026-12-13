import { defaultTorch, distributionURL, withTorch } from './distribution.js'

export interface OfflineOptions {
  /** Identifies the build. Each value has its own app cache. */
  version: string
  /**
   * Files that open the page, stored during installation. Keys are URLs relative to the service worker script.
   * Values are integrity digests, such as `sha256-…`.
   */
  shell?: Readonly<Record<string, string>>
  /** Other files of the build in the same form, stored on first use. */
  assets?: Readonly<Record<string, string>>
  /** The mirrors that the Python session uses. */
  indexURL?: string
  torchURL?: string
}

const runtimeFiles = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']

/**
 * Cache one app build and its pinned Python packages. Call this once, at the top level of a service worker.
 * Requests for any other URL go to the network.
 */
export function serveOffline({ version, shell = {}, assets = {}, indexURL, torchURL }: OfflineOptions): void {
  const worker = self as unknown as ServiceWorkerGlobalScope
  const resolve = (path: string) => new URL(path, worker.location.href).href
  const pages = Object.entries(shell).map(([path, integrity]) => [resolve(path), integrity] as const)
  const files = new Map(pages)
  for (const [path, integrity] of Object.entries(assets)) files.set(resolve(path), integrity)
  const index = distributionURL(indexURL, worker.location.href)
  const torch = resolve(torchURL ?? defaultTorch)
  const runtime = new Set(runtimeFiles.map((name) => new URL(name, index).href))

  // Serialized URLs contain no spaces, so this prefix cannot match the caches of a nested scope.
  const prefix = `pywell ${worker.registration.scope} `
  const appCache = `${prefix}app ${version}`
  // Builds share the packages until they pin another distribution.
  const packageCache = `${prefix}packages ${index} ${torch}`
  let packages: Promise<Set<string>> | undefined

  async function load(event: FetchEvent, name: string, request: Request, integrity?: string): Promise<Response> {
    const cache = await caches.open(name)
    const hit = await cache.match(request.url, { ignoreVary: true })
    if (hit) return hit
    // Pyodide sets the integrity of each wheel request, so fetch rejects a wrong wheel before it can be stored.
    const response = integrity ? await fetch(request, { integrity }).catch(() => undefined) : await fetch(request)
    // A server can answer with another build's file. Pass it on without storing it.
    if (!response) return fetch(request)
    if (response.status === 200 && !response.redirected) {
      // A full disk must not fail the request.
      event.waitUntil(cache.put(request.url, response.clone()).catch(() => {}))
    }
    return response
  }

  async function readIndex(event: FetchEvent): Promise<Set<string>> {
    const response = await load(event, packageCache, new Request(new URL('pyodide-lock.json', index)))
    const lock = withTorch(await response.json(), torch)
    return new Set(Object.values(lock.packages).map(({ file_name }) => new URL(file_name, index).href))
  }

  async function loadPackage(event: FetchEvent): Promise<Response> {
    packages ??= readIndex(event)
    const names = await packages.catch(() => (packages = undefined))
    return names?.has(event.request.url) ? load(event, packageCache, event.request) : fetch(event.request)
  }

  async function openPage(request: Request, url: string): Promise<Response> {
    const stored = async () => (await caches.open(appCache)).match(url, { ignoreVary: true })
    let response: Response
    try {
      response = await fetch(request)
    } catch (error) {
      const page = await stored()
      if (page) return page
      throw error
    }
    if (response.status < 500) return response
    return (await stored()) ?? response
  }

  worker.addEventListener('install', (event) => {
    const requests = pages.map(
      ([url, integrity]) =>
        new Request(url, { integrity, cache: url === resolve('./') ? 'no-cache' : 'force-cache', redirect: 'error' }),
    )
    event.waitUntil(caches.open(appCache).then((cache) => cache.addAll(requests)))
  })

  worker.addEventListener('activate', (event) => {
    async function activate() {
      const stale = (await caches.keys()).filter(
        (name) => name.startsWith(prefix) && name !== appCache && name !== packageCache,
      )
      await Promise.all(stale.map((name) => caches.delete(name)))
      // Let the first visit store packages without a reload.
      await worker.clients.claim()
    }
    event.waitUntil(activate())
  })

  worker.addEventListener('fetch', (event) => {
    const { request } = event
    if (request.method !== 'GET' || request.headers.has('Range')) return
    if (request.mode === 'navigate') {
      const page = new URL(request.url)
      page.search = page.hash = ''
      if (files.has(page.href)) event.respondWith(openPage(request, page.href))
    } else if (files.has(request.url)) {
      event.respondWith(load(event, appCache, request, files.get(request.url)))
    } else if (runtime.has(request.url)) {
      event.respondWith(load(event, packageCache, request))
    } else if (request.url === torch || request.url.startsWith(index)) {
      event.respondWith(loadPackage(event))
    }
  })
}
