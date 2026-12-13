import type { EnvironmentLock, Reply, Request } from './protocol.js'

export interface PythonSessionOptions {
  /** Deadline per operation from dispatch, including runtime and package downloads. Defaults to 120 seconds. */
  timeoutMs?: number
  /** Return a fresh dedicated worker on each call. The session owns its lifetime. */
  createWorker?: () => Worker
  /** Mirror of the Pyodide 314.0.2 distribution. */
  indexURL?: string
  /** Optional mirror of the supported PyTorch wheel. */
  torchURL?: string
  /**
   * Names from the pinned package index, such as `['torch']`, to download while each new interpreter starts.
   * Packages load on demand by default.
   */
  preload?: readonly string[]
  onOutput?: (event: { stream: 'stdout' | 'stderr'; text: string }) => void
  onStatus?: (message: string) => void
  onFigure?: (png: Uint8Array) => void
  /** New packages’ stubs and typed Python sources, keyed by path relative to site-packages. */
  onFiles?: (files: Record<string, string>) => void
}

export interface PythonSession {
  /** Start the interpreter and load `preload` packages without running user code. Queued like other jobs. */
  prepare(): Promise<void>
  run(source: string): Promise<void>
  install(requirements: readonly string[]): Promise<void>
  /** Check `requires-python` and install `[project].dependencies` from the text of a pyproject.toml file. */
  installProject(pyproject: string): Promise<void>
  /** Give later runs an empty `__main__` namespace. Loaded modules and packages stay. Queued like other jobs. */
  clearGlobals(): Promise<void>
  /** Stop the worker and reject pending jobs. The next job gets a clean interpreter. */
  reset(): void
  /** Stop the worker and permanently reject further jobs. */
  close(): void
}

interface Job {
  request: Request
  resolve: () => void
  reject: (reason: Error) => void
}

function defaultWorker(): Worker {
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
}

/** Runs and installs share one interpreter and execute in submission order. */
export function createPythonSession(options: PythonSessionOptions = {}): PythonSession {
  return startSession(options)
}

/** Internal. With a lock, each interpreter verifies and loads those packages instead of `preload`. */
export function startSession(options: PythonSessionOptions, lock?: EnvironmentLock): PythonSession {
  const { timeoutMs = 120_000, createWorker = defaultWorker, indexURL, torchURL } = options
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError('timeoutMs must be an integer between 1 and 2147483647')
  }

  // Copy the caller's list. Every replacement interpreter must load the same packages.
  const shared = { indexURL, torchURL, lock, preload: options.preload && [...options.preload] }
  let closed = false
  let nextId = 1
  let worker: Worker | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const queue: Job[] = []

  function stop(reason: Error): void {
    clearTimeout(timer)
    const previous = worker
    worker = undefined
    // Queued jobs may rely on variables and packages that have just been lost.
    for (const job of queue.splice(0)) job.reject(reason)
    previous?.terminate()
  }

  function receive(reply: Reply): void {
    const job = queue[0]
    if (!job || reply?.id !== job.request.id) return
    switch (reply.type) {
      case 'status':
        return options.onStatus?.(reply.message)
      case 'output':
        return options.onOutput?.({ stream: reply.stream, text: reply.text })
      case 'figure':
        return options.onFigure?.(reply.png)
      case 'files':
        return options.onFiles?.(reply.files)
      case 'error':
      case 'done':
        clearTimeout(timer)
        queue.shift()
        if (reply.type === 'error') job.reject(new Error(reply.message))
        else job.resolve()
        dispatch()
    }
  }

  function start(): Worker {
    const target = createWorker()
    target.addEventListener('message', (event: MessageEvent<Reply>) => {
      if (worker === target) receive(event.data)
    })
    target.addEventListener('error', (event) => {
      if (worker === target) stop(new Error(event.message || 'Python worker failed'))
    })
    target.addEventListener('messageerror', () => {
      if (worker === target) stop(new Error('Could not decode a message from the Python worker'))
    })
    return target
  }

  function dispatch(): void {
    const job = queue[0]
    if (!job) return
    try {
      if (!worker) {
        const target = start()
        // A host worker factory can reset or close the session before it returns.
        if (queue[0] !== job) return target.terminate()
        worker = target
      }
      timer = setTimeout(() => {
        stop(new DOMException(`Python ${job.request.type} timed out after ${timeoutMs} ms`, 'TimeoutError'))
      }, timeoutMs)
      worker.postMessage({ ...job.request, collectFiles: Boolean(options.onFiles) })
    } catch (error) {
      if (queue[0] === job) stop(error instanceof Error ? error : new Error(String(error)))
    }
  }

  function submit(request: Request): Promise<void> {
    if (closed) return Promise.reject(new Error('Python session is closed'))
    return new Promise<void>((resolve, reject) => {
      queue.push({ request, resolve, reject })
      if (queue.length === 1) dispatch()
    })
  }

  return {
    prepare: () => submit({ type: 'prepare', id: nextId++, ...shared }),
    run: (source) => submit({ type: 'run', id: nextId++, ...shared, source }),
    install: (requirements) => submit({ type: 'install', id: nextId++, ...shared, requirements: [...requirements] }),
    installProject: (pyproject) => submit({ type: 'project', id: nextId++, ...shared, pyproject }),
    clearGlobals: () => submit({ type: 'clear', id: nextId++, ...shared }),
    reset() {
      stop(new DOMException('Python session was reset', 'AbortError'))
    },
    close() {
      closed = true
      stop(new DOMException('Python session is closed', 'AbortError'))
    },
  }
}
