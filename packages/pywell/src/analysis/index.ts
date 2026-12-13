import type { Query, Reply, Request } from './protocol.js'
import type { Completion, Definition, Diagnostic, SignatureHelp } from './workspace.js'

export type { CodeAction, Completion, Definition, Diagnostic, Signature, SignatureHelp, TextEdit } from './workspace.js'

export interface AnalyzerOptions {
  /** Python sources and stubs keyed by relative import path, e.g. demo/__init__.pyi. */
  files?: Record<string, string>
  /**
   * Load partial stubs for NumPy, Matplotlib and Torch, so editors know their types before installation.
   * Files for an installed package replace its preview. Off by default.
   */
  previewStubs?: boolean
  /** Supply a dedicated worker running pywell/analysis-worker. */
  createWorker?: () => Worker
}

export interface Analyzer {
  /** Ranges use UTF-16 offsets into the exact source passed to this call. */
  check(source: string): Promise<Diagnostic[]>
  /** Plain text type information at a UTF-16 offset, or null outside a symbol. */
  hover(source: string, offset: number): Promise<string | null>
  /** Suggestions at a UTF-16 offset, best match first, including names that need a new import. */
  complete(source: string, offset: number): Promise<Completion[]>
  /** Signatures of the call around a UTF-16 offset, or null outside a call. */
  signature(source: string, offset: number): Promise<SignatureHelp | null>
  /** Where the symbol at a UTF-16 offset is defined. Overloads give several results. */
  definition(source: string, offset: number): Promise<Definition[]>
  /** Replace all supplementary sources and stubs. An empty object clears them. */
  setFiles(files: Record<string, string>): Promise<void>
  close(): void
}

function defaultWorker(): Worker {
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
}

export function createAnalyzer(options: AnalyzerOptions = {}): Analyzer {
  const { createWorker = defaultWorker, files, previewStubs } = options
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
      const setup = worker ? {} : { initialFiles: installed, previewStubs }
      worker ??= start()
      pending.set(id, (reply) => {
        if (reply.type === 'error') reject(new Error(reply.message))
        else resolve(reply)
      })
      try {
        worker.postMessage({ id, ...setup, ...query } satisfies Request)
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
    async complete(source, offset) {
      const reply = await send({ type: 'complete', source, offset })
      if (reply.type !== 'complete') throw new Error('Expected completions')
      return reply.completions
    },
    async signature(source, offset) {
      const reply = await send({ type: 'signature', source, offset })
      if (reply.type !== 'signature') throw new Error('Expected signature help')
      return reply.help
    },
    async definition(source, offset) {
      const reply = await send({ type: 'definition', source, offset })
      if (reply.type !== 'definition') throw new Error('Expected definitions')
      return reply.definitions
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
