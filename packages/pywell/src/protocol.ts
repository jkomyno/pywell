export type Request = {
  id: number
  indexURL?: string
  torchURL?: string
  preload?: string[]
  collectFiles?: boolean
} & ({ type: 'prepare' } | { type: 'run'; source: string } | { type: 'install'; requirements: string[] })

export type Reply = { id: number } & (
  | { type: 'output'; stream: 'stdout' | 'stderr'; text: string }
  | { type: 'figure'; png: Uint8Array }
  | { type: 'files'; files: Record<string, string> }
  | { type: 'status'; message: string }
  | { type: 'done' }
  | { type: 'error'; message: string }
)
