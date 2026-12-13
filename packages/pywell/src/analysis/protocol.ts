import type { Diagnostic } from './workspace.js'

export type Query =
  | { type: 'check'; source: string }
  | { type: 'hover'; source: string; offset: number }
  | { type: 'files'; files: Record<string, string> }

export type Request = Query & {
  id: number
  initialFiles?: Record<string, string>
}

export type Reply = { id: number } & (
  | { type: 'check'; diagnostics: Diagnostic[] }
  | { type: 'hover'; result: string | null }
  | { type: 'files' }
  | { type: 'error'; message: string; fatal?: boolean }
)
