import { pythonVersion } from '../distribution.js'
import { Position, PositionEncoding, Severity, Workspace, type FileHandle } from 'ty_wasm'

export interface Diagnostic {
  from: number
  to: number
  message: string
  severity: 'error' | 'warning' | 'info'
}

const root = '/pywell'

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

export class TyWorkspace {
  private readonly workspace: Workspace
  private main: FileHandle
  private readonly files = new Map<string, FileHandle>()
  private source = ''
  private lines = [0]

  constructor() {
    this.workspace = new Workspace(root, PositionEncoding.Utf16, {
      environment: { 'python-version': pythonVersion },
    })
    this.main = this.workspace.openFile(`${root}/main.py`, '')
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
    const entries = Object.entries(files).map(([path, contents]) => [filePath(path), contents] as const)
    const next = new Map(entries)
    for (const [path, handle] of this.files) {
      if (!next.has(path)) {
        this.workspace.closeFile(handle)
        this.files.delete(path)
      }
    }
    for (const [path, contents] of next) {
      this.files.set(path, this.write(path, contents, this.files.get(path)))
    }
  }

  private update(source: string): void {
    if (this.source === source) return
    this.main = this.write(`${root}/main.py`, source, this.main)
    this.source = source
    this.lines = [0]
    for (const match of source.matchAll(/\r\n?|\n/g)) this.lines.push(match.index + match[0].length)
  }

  check(source: string): Diagnostic[] {
    this.update(source)
    return this.workspace.checkFile(this.main).map((diagnostic): Diagnostic => {
      const range = diagnostic.toRange(this.workspace)
      const from = range ? offset(this.lines, range.start) : 0
      const to = range ? offset(this.lines, range.end) : from
      range?.free()
      const id = diagnostic.id()
      const level = diagnostic.severity()
      const message = diagnostic.message()
      diagnostic.free()
      if (id === 'unresolved-import') {
        return {
          from,
          to,
          severity: 'info',
          message: `${message}. The analyzer needs its Python source or type stubs.`,
        }
      }
      const severity = level === Severity.Info ? 'info' : level === Severity.Warning ? 'warning' : 'error'
      return { from, to, severity, message }
    })
  }

  hover(source: string, index: number): string | null {
    if (!Number.isInteger(index) || index < 0 || index > source.length) return null
    this.update(source)
    const row = this.lines.findLastIndex((start) => start <= index)
    const hover = this.workspace.hover(this.main, new Position(row + 1, index - this.lines[row] + 1))
    if (!hover) return null
    const markdown = hover.markdown
    hover.free()
    return /^```python\n([\s\S]*?)\n```/.exec(markdown)?.[1] ?? markdown
  }

  close(): void {
    for (const handle of this.files.values()) handle.free()
    this.main.free()
    this.workspace.free()
  }
}
