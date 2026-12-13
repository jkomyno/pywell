import type { Lockfile, PyodideAPI } from 'pyodide'
import type { PyDict, PyProxy } from 'pyodide/ffi'
import { distributionURL, withTorch } from './distribution.js'
import type { Reply, Request } from './protocol.js'

const worker: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope
let id = 0
let runtime: Awaited<ReturnType<typeof boot>> | undefined

function send(reply: Reply) {
  worker.postMessage(reply)
}

function status(message: string) {
  send({ id, type: 'status', message })
}

async function get(url: URL) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Cannot load ${url.pathname} (HTTP ${response.status})`)
  return response
}

function writer(stream: 'stdout' | 'stderr') {
  const decoder = new TextDecoder()
  return {
    write(bytes: Uint8Array) {
      const text = decoder.decode(bytes, { stream: true })
      if (text) send({ id, type: 'output', stream, text })
      return bytes.length
    },
  }
}

async function boot(request: Request) {
  const indexURL = distributionURL(request, worker.location.href)
  status(`Loading Python ${request.python ?? '3.14'}…`)
  const lockFileContents = get(new URL('pyodide-lock.json', indexURL)).then(async (response) => {
    const lock: Lockfile = await response.json()
    return withTorch(lock, request.torchURL && new URL(request.torchURL, worker.location.href).href)
  })
  const loader = new URL('pyodide.mjs', indexURL).href
  const [{ loadPyodide }, helper, lock] = await Promise.all([
    import(/* @vite-ignore */ loader) as Promise<typeof import('pyodide')>,
    get(new URL('./runtime.py', import.meta.url)).then((r) => r.text()),
    lockFileContents,
  ])
  const py = await loadPyodide({
    indexURL,
    packageBaseUrl: indexURL,
    lockFileContents: lock,
    env: { MPLBACKEND: 'Agg' },
  })
  py.setStdout(writer('stdout'))
  py.setStderr(writer('stderr'))
  const globals: PyDict = py.runPython('dict()')
  globals.set('emit', (value: PyProxy) => {
    const png: unknown = value.toJs()
    if (!(png instanceof Uint8Array)) throw new Error('Matplotlib returned invalid PNG data')
    send({ id, type: 'figure', png })
  })
  py.runPython(helper, { globals })
  return { py, globals }
}

async function perform({ py, globals }: { py: PyodideAPI; globals: PyDict }, request: Request) {
  const source = request.type === 'run' ? request.source : ''
  const requirements = request.type === 'install' ? request.requirements : []
  if (request.type === 'install' && (!requirements.length || requirements.some((item) => !item.trim()))) {
    throw new Error('Provide a package name or a versioned requirement, for example humanize==4.12.3.')
  }
  if (requirements.length || source.includes('# /// script')) {
    status('Resolving dependencies…')
    globals.set('source', source)
    globals.set('requirements_json', JSON.stringify(requirements))
    await py.runPythonAsync('await prepare(source, requirements_json)', { globals })
  }
  if (request.type === 'install') return
  const failures: string[] = []
  await py.loadPackagesFromImports(source, {
    messageCallback: status,
    errorCallback: (message) => failures.push(message),
  })
  if (failures.length) throw new Error(failures.join('\n'))
  status('Running Python…')
  try {
    const value: unknown = await py.runPythonAsync(source, { filename: 'main.py' })
    if (value instanceof py.ffi.PyProxy) value.destroy()
    py.runPython('render_figures(emit)', { globals })
  } finally {
    py.runPython('sys.stdout.flush(); sys.stderr.flush()', { globals })
  }
}

worker.onmessage = async ({ data }: MessageEvent<Request>) => {
  id = data.id
  try {
    runtime ??= await boot(data)
    await perform(runtime, data)
    send({ id, type: 'done' })
  } catch (error) {
    send({ id, type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
