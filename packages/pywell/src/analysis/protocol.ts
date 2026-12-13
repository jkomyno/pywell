import type { Completion, Definition, Diagnostic, SignatureHelp } from './workspace.js'

export type Query =
  | { type: 'check'; source: string }
  | { type: 'hover' | 'complete' | 'signature' | 'definition'; source: string; offset: number }
  | { type: 'files'; files: Record<string, string> }

export type Request = Query & {
  id: number
  initialFiles?: Record<string, string>
  previewStubs?: boolean
}

export type Reply = { id: number } & (
  | { type: 'check'; diagnostics: Diagnostic[] }
  | { type: 'hover'; result: string | null }
  | { type: 'complete'; completions: Completion[] }
  | { type: 'signature'; help: SignatureHelp | null }
  | { type: 'definition'; definitions: Definition[] }
  | { type: 'files' }
  | { type: 'error'; message: string; fatal?: boolean }
)
