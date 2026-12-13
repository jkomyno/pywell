import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync } from 'ty_wasm'
import { beforeAll, describe, expect, it } from 'vitest'
import { createAnalyzer } from '../../src/analysis/index.js'
import type { Request, Reply } from '../../src/analysis/protocol.js'
import { TyWorkspace } from '../../src/analysis/workspace.js'

beforeAll(() => {
  const path = createRequire(import.meta.url).resolve('ty_wasm/ty_wasm_bg.wasm')
  initSync({ module: readFileSync(path) })
})

describe('Python analysis', () => {
  it('infers types and checks edits with UTF-16 ranges', ({ onTestFinished }) => {
    const analyzer = new TyWorkspace()
    onTestFinished(() => analyzer.close())
    const source = 'title = "🌊"\r\nlabel = "🐍"; values = [1, 2, 3]\r\n'
    expect(analyzer.hover(source, source.indexOf('values') + 2)).toBe('list[int]')
    const broken = source + 'tag = "📊"; count: int = "wrong"'
    const errors = analyzer.check(broken)
    expect(errors).toHaveLength(1)
    expect(errors[0].severity).toBe('error')
    expect(broken.slice(errors[0].from, errors[0].to)).toBe('"wrong"')
    expect(analyzer.check(source)).toEqual([])
    expect(analyzer.hover(source, -1)).toBeNull()
    expect(analyzer.hover(source, source.length + 1)).toBeNull()
    expect(analyzer.check('x =')[0].severity).toBe('error')
    for (let i = 0; i < 32; i++) {
      expect(analyzer.hover(`x = ${i}`, 0)).toBe(`Literal[${i}]`)
    }
  })

  it('rechecks the same buffer after supplying, changing or removing package stubs', ({ onTestFinished }) => {
    const analyzer = new TyWorkspace()
    onTestFinished(() => analyzer.close())
    const source = 'from demo import double\nresult = double(2)'
    const index = source.indexOf('result')
    expect(analyzer.check(source)[0].severity).toBe('info')
    analyzer.setFiles({ 'demo/__init__.pyi': 'def double(value: int) -> int: ...' })
    expect(analyzer.check(source)).toEqual([])
    expect(analyzer.hover(source, index)).toBe('int')
    analyzer.setFiles({ 'demo/__init__.pyi': 'def double(value: str) -> str: ...' })
    expect(analyzer.check(source)[0].severity).toBe('error')
    expect(analyzer.hover(source, index)).toBe('str')
    expect(() => analyzer.setFiles({ '../outside.py': 'pass' })).toThrow('relative')
    expect(analyzer.hover(source, index)).toBe('str')
    analyzer.setFiles({})
    expect(analyzer.check(source)[0].severity).toBe('info')
  })
})

class AnalysisWorker extends EventTarget implements Worker {
  onmessage = null
  onerror = null
  onmessageerror = null
  stopped = false
  requests: Request[] = []
  postMessage(request: Request): void {
    this.requests.push(structuredClone(request))
  }
  terminate(): void {
    this.stopped = true
  }
  send(data: Reply): void {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
}

it('correlates concurrent queries, recovers from startup errors and closes pending checks', async () => {
  const workers: AnalysisWorker[] = []
  const analyzer = createAnalyzer({
    previewStubs: true,
    createWorker() {
      const worker = new AnalysisWorker()
      workers.push(worker)
      return worker
    },
  })
  expect(workers).toHaveLength(0)
  const check = analyzer.check('x = 1')
  const hover = analyzer.hover('x = 2', 0)
  const first = workers[0]
  first.send({ id: first.requests[1].id, type: 'hover', result: 'Literal[2]' })
  first.send({ id: first.requests[0].id, type: 'check', diagnostics: [] })
  expect(await hover).toBe('Literal[2]')
  expect(await check).toEqual([])
  const files = { 'pkg.pyi': 'x: int' }
  const change = analyzer.setFiles(files)
  files['pkg.pyi'] = 'x: float'
  first.send({ id: first.requests[2].id, type: 'files' })
  await change
  const failing = analyzer.check('import pkg')
  expect(first.requests.map(({ previewStubs }) => previewStubs)).toEqual([true, ...Array(3).fill(undefined)])
  const pending = analyzer.hover('import pkg', 7)
  first.send({ id: first.requests[3].id, type: 'error', fatal: true, message: 'engine stopped' })
  await expect(failing).rejects.toThrow('engine stopped')
  await expect(pending).rejects.toThrow('engine stopped')
  expect(first.stopped).toBe(true)
  const retry = analyzer.check('import pkg')
  expect(workers[1].requests[0]).toMatchObject({ initialFiles: { 'pkg.pyi': 'x: int' }, previewStubs: true })
  analyzer.close()
  await expect(retry).rejects.toThrow('closed')
  await expect(analyzer.check('pass')).rejects.toThrow('closed')
})

it('matches each editor query with its own reply', async () => {
  const worker = new AnalysisWorker()
  const analyzer = createAnalyzer({ createWorker: () => worker })
  const replies = Promise.all([
    analyzer.complete('pri', 3),
    analyzer.signature('print()', 6),
    analyzer.definition('print', 2),
  ])
  expect(worker.requests).toMatchObject([
    { type: 'complete', source: 'pri', offset: 3 },
    { type: 'signature', source: 'print()', offset: 6 },
    { type: 'definition', source: 'print', offset: 2 },
  ])
  const [first, second, third] = worker.requests
  const completions = [{ label: 'print', insert: 'print', edits: [] }]
  const definitions = [{ path: 'main.py', from: 0, to: 5, preview: 'print' }]
  worker.send({ id: third.id, type: 'definition', definitions })
  worker.send({ id: second.id, type: 'signature', help: null })
  worker.send({ id: first.id, type: 'complete', completions })
  expect(await replies).toEqual([completions, null, definitions])
  analyzer.close()
  await expect(analyzer.complete('pri', 3)).rejects.toThrow('closed')
})

it('retires a worker returned by a factory that closed the analyzer', async () => {
  const worker = new AnalysisWorker()
  const analyzer = createAnalyzer({
    createWorker() {
      analyzer.close()
      return worker
    },
  })
  await expect(analyzer.check('pass')).rejects.toThrow('closed')
  expect(worker.stopped).toBe(true)
  expect(worker.requests).toEqual([])
})
