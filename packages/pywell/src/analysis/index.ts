import type { Query, Reply, Request } from './protocol.js'
import type { Diagnostic } from './workspace.js'

export type { Diagnostic } from './workspace.js'

export interface AnalyzerOptions {
  /** Language version for ty. Defaults to 3.14. */
  python?: '3.14' | '3.15'
  /** Python sources and stubs keyed by relative import path, e.g. demo/__init__.pyi. */
  files?: Record<string, string>
  /** Supply a dedicated worker running pywell/analysis-worker. */
  createWorker?: () => Worker
}

export interface Analyzer {
  /** Ranges use UTF-16 offsets into the exact source passed to this call. */
  check(source: string): Promise<Diagnostic[]>
  /** Plain text type information at a UTF-16 offset, or null outside a symbol. */
  hover(source: string, offset: number): Promise<string | null>
  /** Replace all supplementary sources and stubs. An empty object clears them. */
  setFiles(files: Record<string, string>): Promise<void>
  close(): void
}

function defaultWorker(): Worker {
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
}

export function createAnalyzer({ createWorker = defaultWorker, files, python }: AnalyzerOptions = {}): Analyzer {
  const pending = new Map<number, (reply: Reply) => void>()
  let worker: Worker | undefined
  let installed = { ...files }
  let nextId = 0
  let closed = false

  function stop(message: string): void {
    worker?.terminate()
    worker = undefined
    for (const [id, settle] of pending) settle({ id, type: 'error', message })
    pending.clear()
  }

  function start(): Worker {
    const target = createWorker()
    if (closed) {
      target.terminate()
      throw new Error('Analyzer is closed')
    }
    target.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
      if (target !== worker) return
      if (data.type === 'error' && data.fatal) return stop(data.message)
      pending.get(data.id)?.(data)
      pending.delete(data.id)
    })
    target.addEventListener('error', (event) => {
      if (target === worker) stop(event.message || 'Python type checker failed to start')
    })
    target.addEventListener('messageerror', () => {
      if (target === worker) stop('Could not decode a reply from the Python type checker')
    })
    return target
  }

  function send(query: Query): Promise<Reply> {
    return new Promise((resolve, reject) => {
      if (closed) throw new Error('Analyzer is closed')
      const id = ++nextId
      const init = worker ? undefined : { python, files: installed }
      worker ??= start()
      pending.set(id, (reply) => {
        if (reply.type === 'error') reject(new Error(reply.message))
        else resolve(reply)
      })
      try {
        worker.postMessage({ id, init, ...query } satisfies Request)
      } catch (error) {
        stop(String(error))
      }
    })
  }

  return {
    async check(source) {
      const reply = await send({ type: 'check', source })
      if (reply.type !== 'check') throw new Error('Expected diagnostics')
      return reply.diagnostics
    },
    async hover(source, offset) {
      const reply = await send({ type: 'hover', source, offset })
      if (reply.type !== 'hover') throw new Error('Expected hover information')
      return reply.result
    },
    async setFiles(replacement) {
      const snapshot = { ...replacement }
      await send({ type: 'files', files: snapshot })
      installed = snapshot
    },
    close() {
      closed = true
      installed = {}
      stop('Analyzer is closed')
    },
  }
}
