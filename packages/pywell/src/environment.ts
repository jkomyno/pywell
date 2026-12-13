import { distributionURL, loadIndex, resolveEnvironment, verifyEnvironment } from './distribution.js'
import type { EnvironmentLock } from './protocol.js'
import { startSession, type PythonSession, type PythonSessionOptions } from './session.js'

export interface PythonEnvironmentOptions extends Pick<
  PythonSessionOptions,
  'timeoutMs' | 'createWorker' | 'indexURL' | 'torchURL' | 'onStatus'
> {
  /** Exact versions from the package index, such as `{ numpy: '2.4.3' }`. Provide either this or `lock`. */
  dependencies?: Readonly<Record<string, string>>
  /** Replay the result of an earlier `lock()` call. */
  lock?: EnvironmentLock
}

export type PythonSessionEvents = Pick<PythonSessionOptions, 'onOutput' | 'onStatus' | 'onFigure' | 'onFiles'>

export interface PythonEnvironment {
  /** Resolve the pins and their dependencies, or check a replayed lock against the index. Starts no worker. */
  lock(): Promise<EnvironmentLock>
  /** Start one session ahead of time and load every locked package. */
  prepare(): Promise<void>
  /** Hand over the prepared session, or a new one that starts on first use. The caller closes it. */
  createSession(events?: PythonSessionEvents): Promise<PythonSession>
  /** Close a prepared session that nobody claimed and stop creating sessions. */
  close(): void
}

/** Create independent sessions that load the same verified packages. */
export function createEnvironment(options: PythonEnvironmentOptions): PythonEnvironment {
  const { timeoutMs, createWorker, onStatus } = options
  const { dependencies, lock: locked } = structuredClone({ dependencies: options.dependencies, lock: options.lock })
  if (Boolean(dependencies) === Boolean(locked)) throw new TypeError('Provide either dependencies or lock')

  const base = globalThis.location?.href
  const indexURL = distributionURL(options.indexURL, base)
  const torchURL = options.torchURL && new URL(options.torchURL, base).href
  let closed = false
  let resolved: Promise<EnvironmentLock> | undefined
  let spare: ReturnType<typeof open> | undefined

  function resolve(): Promise<EnvironmentLock> {
    if (!resolved) {
      resolved = loadIndex(indexURL, torchURL).then((index) =>
        locked ? verifyEnvironment(index, locked) : resolveEnvironment(index, dependencies ?? {}),
      )
      // Let the next call retry after a network failure.
      resolved.catch(() => (resolved = undefined))
    }
    return resolved
  }

  async function ready(): Promise<EnvironmentLock> {
    const lock = await resolve()
    if (closed) throw new Error('Python environment is closed')
    return lock
  }

  function open(lock: EnvironmentLock) {
    const settings: PythonSessionOptions = { timeoutMs, createWorker, indexURL, torchURL, onStatus }
    return { settings, session: startSession(settings, lock) }
  }

  return {
    lock: async () => structuredClone(await resolve()),
    async prepare() {
      const lock = await ready()
      spare ??= open(lock)
      await spare.session.prepare()
    },
    async createSession(events = {}) {
      const lock = await ready()
      const { settings, session } = spare ?? open(lock)
      spare = undefined
      // Sessions read their callbacks on each event, so a prepared session can adopt them now.
      Object.assign(settings, events)
      return session
    },
    close() {
      closed = true
      spare?.session.close()
      spare = undefined
    },
  }
}
