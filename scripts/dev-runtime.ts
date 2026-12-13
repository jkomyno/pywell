import { createReadStream, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ViteDevServer } from 'vite'
import { distributionURL, runtimeFiles, withTorch } from '../packages/pywell/src/distribution.js'

/** Serve Pyodide as shipped. Vite would otherwise rewrite the loader's Node-only dynamic imports. */
export async function servePython(server: ViteDevServer) {
  const runtime = fileURLToPath(new URL('../packages/pywell/node_modules/pyodide/', import.meta.url))
  const wheels = fileURLToPath(new URL('../.cache/wheels/', import.meta.url))
  const files = new Map<string, string>(runtimeFiles.map((name) => [name, join(runtime, name)]))
  const lock = withTorch(JSON.parse(await readFile(join(runtime, 'pyodide-lock.json'), 'utf8')))
  for (const entry of Object.values(lock.packages)) {
    const remote = new URL(entry.file_name, distributionURL())
    const name = basename(remote.pathname)
    const local = join(wheels, name)
    if (existsSync(local)) {
      files.set(name, local)
      entry.file_name = name
    } else {
      entry.file_name = remote.href
    }
  }
  const index = JSON.stringify(lock)
  server.middlewares.use('/__python', (request, response, next) => {
    const name = request.url?.slice(1) ?? ''
    const path = files.get(name)
    if (!path || (request.method !== 'GET' && request.method !== 'HEAD')) return next()
    if (name === 'pyodide-lock.json') {
      response.setHeader('Content-Type', 'application/json')
      return response.end(index)
    }
    const type = name.endsWith('.mjs')
      ? 'text/javascript'
      : name.endsWith('.wasm')
        ? 'application/wasm'
        : 'application/octet-stream'
    response.setHeader('Content-Type', type)
    createReadStream(path).on('error', next).pipe(response)
  })
}
