export type Request = {
  id: number
  python?: '3.14' | '3.15'
  indexURL?: string
  torchURL?: string
  collectFiles?: boolean
} & ({ type: 'run'; source: string } | { type: 'install'; requirements: string[] })

export type Reply = { id: number } & (
  | { type: 'output'; stream: 'stdout' | 'stderr'; text: string }
  | { type: 'figure'; png: Uint8Array }
  | { type: 'files'; files: Record<string, string> }
  | { type: 'status'; message: string }
  | { type: 'done' }
  | { type: 'error'; message: string }
)
