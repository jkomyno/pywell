import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync } from 'ty_wasm'
import { beforeAll, describe, expect, it } from 'vitest'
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
    const analyzer = new TyWorkspace('3.15')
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
