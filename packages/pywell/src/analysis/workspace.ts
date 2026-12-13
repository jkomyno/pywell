import { pythonVersion } from '../distribution.js'
import {
  CompletionKind,
  Position,
  PositionEncoding,
  Severity,
  Workspace,
  type FileHandle,
  type Range,
  type TextEdit as TyEdit,
} from 'ty_wasm'
import { requirementFor } from './packages.js'

/** Replace a range of the analyzed source. Edits in one list all refer to the original text. */
export interface TextEdit {
  from: number
  to: number
  insert: string
}

export interface CodeAction {
  title: string
  edits: TextEdit[]
}

export interface Diagnostic {
  from: number
  to: number
  message: string
  severity: 'error' | 'warning' | 'info'
  /** Fixes from ty, such as adding an import or an ignore comment. */
  actions: CodeAction[]
  /** Exact pin from the default package index that provides an unresolved import, for well-known modules only. */
  requirement?: string
}

export interface Completion {
  label: string
  insert: string
  /** Lowercase ty kind, such as `function`, `class` or `module`. */
  kind?: string
  /** Inferred type or signature. */
  detail?: string
  documentation?: string
  /** Module that `edits` import the name from. */
  module?: string
  /** Changes elsewhere in the source, such as a new import. */
  edits: TextEdit[]
}

export interface Signature {
  label: string
  documentation?: string
  parameters: Array<{ label: string; documentation?: string }>
  activeParameter?: number
}

export interface SignatureHelp {
  signatures: Signature[]
  active: number
}

export interface Definition {
  /** `main.py`, a path passed to `setFiles`, or a `vendored://` path for ty's bundled standard library stubs. */
  path: string
  /** Range of the name within that file. */
  from: number
  to: number
  /** Start of the declaration, or of the file for a module. */
  preview: string
}

const root = '/pywell'
const previewLength = 2000

function filePath(path: string): string {
  if (
    path === 'main.py' ||
    path === 'main.pyi' ||
    !/\.pyi?$/.test(path) ||
    /[\\\0]/.test(path) ||
    path.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error(`Expected a relative Python source or stub path other than main.py or main.pyi, got ${path}`)
  }
  return `${root}/${path}`
}

// ty reports one-based UTF-16 line and column pairs. Editors use absolute UTF-16 offsets.
function offset(lines: number[], position: Position): number {
  const result = lines[position.line - 1] + position.column - 1
  position.free()
  return result
}

function span(lines: number[], range: Range): { from: number; to: number } {
  const result = { from: offset(lines, range.start), to: offset(lines, range.end) }
  range.free()
  return result
}

function lineStarts(source: string): number[] {
  return [0, ...Array.from(source.matchAll(/\r\n?|\n/g), (match) => match.index + match[0].length)]
}

function createWorkspace(): Workspace {
  return new Workspace(root, PositionEncoding.Utf16, { environment: { 'python-version': pythonVersion } })
}

export class TyWorkspace {
  private workspace: Workspace
  private main: FileHandle
  private readonly files = new Map<string, FileHandle>()
  private source = ''
  private lines = [0]

  /** Previews are partial stubs. Installed files for the same package replace them. */
  constructor(private readonly previews: Record<string, string> = {}) {
    this.workspace = createWorkspace()
    this.main = this.workspace.openFile(`${root}/main.py`, '')
    this.setFiles({})
  }

  private write(path: string, contents: string, handle?: FileHandle): FileHandle {
    if (handle) {
      this.workspace.updateFile(handle, contents)
      // ty can coalesce two writes with the same timestamp into a single revision.
      if (this.workspace.sourceText(handle) === contents) return handle
      this.workspace.closeFile(handle)
    }
    return this.workspace.openFile(path, contents)
  }

  setFiles(files: Record<string, string>): void {
    // A package's own modules can expect names that its preview lacks, so its root module replaces the whole preview.
    const roots = new Set(Object.keys(files).map((path) => /^([^/]+?)(?:\/__init__)?\.pyi?$/.exec(path)?.[1]))
    const previews = Object.entries(this.previews).filter(([path]) => !roots.has(path.split('/')[0]))
    const entries = [...previews, ...Object.entries(files)]
    const next = new Map(entries.map(([path, contents]) => [filePath(path), contents]))
    // ty keeps the directories of closed files and resolves them as namespace packages without members.
    if ([...this.files.keys()].some((path) => !next.has(path))) {
      this.close()
      this.files.clear()
      this.workspace = createWorkspace()
      this.main = this.workspace.openFile(`${root}/main.py`, this.source)
    }
    for (const [path, contents] of next) {
      this.files.set(path, this.write(path, contents, this.files.get(path)))
    }
  }

  private update(source: string): void {
    if (this.source === source) return
    this.main = this.write(`${root}/main.py`, source, this.main)
    this.source = source
    this.lines = lineStarts(source)
  }

  /** Load the source and convert an offset. ty takes ownership of the returned position. */
  private locate(source: string, index: number): Position | undefined {
    if (!Number.isInteger(index) || index < 0 || index > source.length) return
    this.update(source)
    const row = this.lines.findLastIndex((start) => start <= index)
    return new Position(row + 1, index - this.lines[row] + 1)
  }

  // Each wasm-bindgen getter returns a new object that the caller must free.
  private edits(edits: TyEdit[] = []): TextEdit[] {
    return edits.map((edit) => {
      const result = { ...span(this.lines, edit.range), insert: edit.new_text }
      edit.free()
      return result
    })
  }

  check(source: string): Diagnostic[] {
    this.update(source)
    return this.workspace.checkFile(this.main).map((diagnostic): Diagnostic => {
      const range = diagnostic.toRange(this.workspace)
      const { from, to } = range ? span(this.lines, range) : { from: 0, to: 0 }
      const id = diagnostic.id()
      const level = diagnostic.severity()
      const message = diagnostic.message()
      const actions = (this.workspace.codeActions(this.main, diagnostic) ?? []).map((action): CodeAction => {
        const result = { title: action.title, edits: this.edits(action.edits) }
        action.free()
        return result
      })
      diagnostic.free()
      if (id === 'unresolved-import') {
        // The same ID covers a missing member of a module that does resolve.
        const module = /^Cannot resolve imported module `([^`]+)`/.exec(message)?.[1]
        return {
          from,
          to,
          severity: 'info',
          message: `${message}. The analyzer needs its Python source or type stubs.`,
          actions,
          requirement: module && requirementFor(module),
        }
      }
      const severity = level === Severity.Info ? 'info' : level === Severity.Warning ? 'warning' : 'error'
      return { from, to, severity, message, actions }
    })
  }

  hover(source: string, index: number): string | null {
    const position = this.locate(source, index)
    const hover = position && this.workspace.hover(this.main, position)
    if (!hover) return null
    const markdown = hover.markdown
    hover.free()
    return /^```python\n([\s\S]*?)\n```/.exec(markdown)?.[1] ?? markdown
  }

  complete(source: string, index: number): Completion[] {
    const position = this.locate(source, index)
    if (!position) return []
    return this.workspace.completions(this.main, position).map((item): Completion => {
      const { name, kind } = item
      const result = {
        label: name,
        insert: item.insert_text ?? name,
        kind: kind === undefined ? undefined : CompletionKind[kind].toLowerCase(),
        detail: item.detail,
        documentation: item.documentation,
        module: item.module_name,
        edits: this.edits(item.additional_text_edits),
      }
      item.free()
      return result
    })
  }

  signature(source: string, index: number): SignatureHelp | null {
    // ty finds no enclosing call at the very end of a file, which is where an unclosed call is typed.
    const position = this.locate(index === source.length ? source + '\n' : source, index)
    const help = position && this.workspace.signatureHelp(this.main, position)
    if (!help) return null
    const active = help.active_signature ?? 0
    const signatures = help.signatures.map((item): Signature => {
      const parameters = item.parameters.map((parameter) => {
        const result = { label: parameter.label, documentation: parameter.documentation }
        parameter.free()
        return result
      })
      const result = {
        label: item.label,
        documentation: item.documentation,
        parameters,
        activeParameter: item.active_parameter,
      }
      item.free()
      return result
    })
    help.free()
    return signatures.length ? { signatures, active } : null
  }

  definition(source: string, index: number): Definition[] {
    const position = this.locate(source, index)
    if (!position) return []
    return this.workspace.gotoDefinition(this.main, position).map((link): Definition => {
      const path = link.path
      const text = this.read(path)
      const lines = lineStarts(text)
      const full = span(lines, link.full_range)
      const selection = link.selection_range
      const { from, to } = selection ? span(lines, selection) : full
      link.free()
      const end = full.to > full.from ? Math.min(full.to, full.from + previewLength) : full.from + previewLength
      return {
        path: path.startsWith(root + '/') ? path.slice(root.length + 1) : path,
        from,
        to,
        preview: text.slice(full.from, end),
      }
    })
  }

  private read(path: string): string {
    if (path === `${root}/main.py`) return this.source
    const open = this.files.get(path)
    if (open) return this.workspace.sourceText(open)
    const vendored = this.workspace.getVendoredFile(path.replace('vendored://', ''))
    const text = this.workspace.sourceText(vendored)
    vendored.free()
    return text
  }

  close(): void {
    for (const handle of this.files.values()) handle.free()
    this.main.free()
    this.workspace.free()
  }
}
