/** A JSON-safe record of exact pins and every index package they need, sorted by name. */
export interface EnvironmentLock {
  lockVersion: number
  python: string
  abi: string
  dependencies: Record<string, string>
  packages: Array<{ name: string; version: string; sha256: string; depends: string[] }>
}

export type Request = {
  id: number
  indexURL?: string
  torchURL?: string
  preload?: string[]
  lock?: EnvironmentLock
  collectFiles?: boolean
} & (
  | { type: 'prepare' | 'clear' }
  | { type: 'run'; source: string }
  | { type: 'install'; requirements: string[] }
  | { type: 'project'; pyproject: string }
)

export type Reply = { id: number } & (
  | { type: 'output'; stream: 'stdout' | 'stderr'; text: string }
  | { type: 'figure'; png: Uint8Array }
  | { type: 'files'; files: Record<string, string> }
  | { type: 'status'; message: string }
  | { type: 'done' }
  | { type: 'error'; message: string }
)
