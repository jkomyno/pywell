import type { PyDict, PyProxy } from 'pyodide/ffi'
import { createOutput } from './output.js'
import { distributionURL, get, loadIndex, pinnedPackages, pythonVersion, verifyEnvironment } from './distribution.js'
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

async function boot(request: Request) {
  const indexURL = distributionURL(request.indexURL, worker.location.href)
  status(`Loading Python ${pythonVersion}…`)
  const torchURL = request.torchURL && new URL(request.torchURL, worker.location.href).href
  const loader = new URL('pyodide.mjs', indexURL).href
  const [{ loadPyodide }, helper, lock] = await Promise.all([
    import(/* @vite-ignore */ loader) as Promise<typeof import('pyodide')>,
    get(new URL('./runtime.py', import.meta.url)).then((r) => r.text()),
    loadIndex(indexURL, torchURL),
  ])
  // Pyodide checks downloads against this index, so it must still carry the digests from the environment's lock.
  const names = request.lock && verifyEnvironment(lock, request.lock).packages.map(({ name }) => name)
  const packages = pinnedPackages(lock, names ?? request.preload ?? [])
  const py = await loadPyodide({
    indexURL,
    packageBaseUrl: indexURL,
    lockFileContents: lock,
    env: { MPLBACKEND: 'Agg' },
    packages,
  })
  // Pyodide only logs download, digest and install failures for these packages.
  const missing = packages.filter((name) => !py.loadedPackages[name])
  if (missing.length) throw new Error(`Could not preload ${missing.join(', ')}. Check the download and its SHA-256.`)
  const globals: PyDict = py.runPython('dict()')
  globals.set('load', async (name: string) => {
    await py.loadPackage(name, { messageCallback: status })
  })
  globals.set('emit', (value: PyProxy) => {
    const png: unknown = value.toJs()
    if (!(png instanceof Uint8Array)) throw new Error('Matplotlib returned invalid PNG data')
    send({ id, type: 'figure', png })
  })
  py.runPython(helper, { globals })
  const main: PyDict = py.runPython('fresh_main()', { globals })
  return { py, globals, main, indexed: new Set<string>() }
}

function publishTypes({ py, globals, indexed }: Awaited<ReturnType<typeof boot>>) {
  const names = Object.keys(py.loadedPackages).filter((name) => !indexed.has(name))
  if (!names.length) return
  globals.set('names', JSON.stringify(names))
  const files: Record<string, string> = JSON.parse(
    py.runPython('json.dumps(package_files(json.loads(names)))', { globals }),
  )
  for (const name of names) indexed.add(name)
  if (Object.keys(files).length) send({ id, type: 'files', files })
}

async function perform(state: Awaited<ReturnType<typeof boot>>, request: Request) {
  const { py, globals } = state
  const write = createOutput((stream, text) => send({ id, type: 'output', stream, text }), 4 * 1024 * 1024, 8192)
  py.setStdout({ write: (bytes) => write('stdout', bytes) })
  py.setStderr({ write: (bytes) => write('stderr', bytes) })
  if (request.type === 'clear') {
    const previous = state.main
    state.main = py.runPython('fresh_main()', { globals })
    previous.destroy()
    // Functions form cycles with their namespace. A full collection also scans every loaded module, which
    // took half of a warm Torch run. Free young cycles now and leave older ones to automatic collection.
    py.runPython('gc.collect(0)', { globals })
    return
  }
  if (request.type === 'project') {
    status('Resolving dependencies…')
    globals.set('source', request.pyproject)
    await py.runPythonAsync('await prepare_project(source, load)', { globals })
  }
  const source = request.type === 'run' ? request.source : ''
  const requirements = request.type === 'install' ? request.requirements : []
  if (request.type === 'install' && (!requirements.length || requirements.some((item) => !item.trim()))) {
    throw new Error('Provide a package name or a versioned requirement, for example humanize==4.12.3.')
  }
  if (requirements.length || source.includes('# /// script')) {
    status('Resolving dependencies…')
    globals.set('source', source)
    globals.set('requirements_json', JSON.stringify(requirements))
    await py.runPythonAsync('await prepare(source, requirements_json, load)', { globals })
  }
  const failures: string[] = []
  if (source)
    await py.loadPackagesFromImports(source, {
      messageCallback: status,
      errorCallback: (message) => failures.push(message),
    })
  if (failures.length) throw new Error(failures.join('\n'))
  if (request.collectFiles) {
    try {
      publishTypes(state)
    } catch (error) {
      status('Type declarations unavailable: ' + String(error))
    }
  }
  if (request.type !== 'run') return
  if (py.loadedPackages.matplotlib) py.runPython('configure_plotting(emit)', { globals })
  status('Running Python…')
  try {
    const value: unknown = await py.runPythonAsync(source, { filename: 'main.py', globals: state.main })
    if (value instanceof py.ffi.PyProxy) value.destroy()
    py.runPython('render_figures(emit)', { globals })
  } catch (error) {
    py.runPython('close_figures()', { globals })
    throw error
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
