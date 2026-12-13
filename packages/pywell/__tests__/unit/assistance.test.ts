import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync } from 'ty_wasm'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TyWorkspace, type TextEdit } from '../../src/analysis/workspace.js'

let engine: TyWorkspace
beforeAll(() => {
  const path = createRequire(import.meta.url).resolve('ty_wasm/ty_wasm_bg.wasm')
  initSync({ module: readFileSync(path) })
})
beforeEach(() => {
  engine = new TyWorkspace()
  engine.setFiles({ 'demo/__init__.pyi': 'def double(value: int) -> int:\n    """Twice."""\n' })
})
afterEach(() => engine.close())

function apply(source: string, edits: TextEdit[]): string {
  return edits
    .toSorted((a, b) => b.from - a.from)
    .reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), source)
}

describe('editor assistance', () => {
  it('completes members from inferred types and supplied stubs', () => {
    const source = 'icon = "🌊"; icon.up'
    const [upper] = engine.complete(source, source.length)
    expect(upper).toMatchObject({ label: 'upper', insert: 'upper', kind: 'method', edits: [] })
    expect(engine.complete(source + '()', source.length)[0].label).toBe('upper')
    const member = 'import demo\ndemo.'
    expect(engine.complete(member, member.length)[0]).toMatchObject({
      label: 'double',
      kind: 'function',
      detail: 'def double(value: int) -> int',
      documentation: expect.stringContaining('Twice.'),
    })
    for (const text of ['# demo', '"demo']) expect(engine.complete(text, text.length)).toEqual([])
    expect(engine.complete(source, source.length + 1)).toEqual([])
  })

  it('adds or extends imports with completions', () => {
    for (const [source, expected] of [
      ['icon = "🌊"\r\nPath', 'from pathlib import Path\r\nicon = "🌊"\r\nPath'],
      ['x = "🌊"; from pathlib import PurePath\r\nPath', 'x = "🌊"; from pathlib import PurePath, Path\r\nPath'],
    ]) {
      const item = engine.complete(source, source.length).find(({ module }) => module === 'pathlib')
      expect(item?.label).toBe('Path')
      expect(apply(source, item?.edits ?? [])).toBe(expected)
    }
  })

  it('describes the active parameter in finished and unfinished calls', () => {
    const source = 'def f(a: int, *, b: str = ""):\n    """Doc."""\nf(1, b='
    for (const text of [source, source + ')', source + ')\nx = 1']) {
      const help = engine.signature(text, source.length)
      expect(help).toMatchObject({ active: 0, signatures: [{ activeParameter: 1, documentation: 'Doc.\n' }] })
      expect(help?.signatures[0].parameters.map(({ label }) => label)).toEqual(['a: int', 'b: str = ""'])
    }
    const overloaded = engine.signature('max(1,', 6)
    expect(overloaded?.signatures.length).toBeGreaterThan(1)
    expect(overloaded?.signatures[0].parameters[1].label).toMatch(/^arg2/)
    expect(overloaded?.signatures[0].activeParameter).toBe(1)
    expect(engine.signature('x = 1', 5)).toBeNull()
    expect(engine.signature('x = 1', -1)).toBeNull()
  })

  it('finds definitions in the source, supplied stubs and the standard library', () => {
    const source = 'icon = "🌊"; greet = lambda: 1\r\n\r\ngreet'
    const from = source.indexOf('greet')
    expect(engine.definition(source, source.length)).toEqual([
      { path: 'main.py', from, to: from + 5, preview: expect.stringMatching(/^greet/) },
    ])
    expect(engine.definition('from demo import double\ndouble', 30)).toEqual([
      { path: 'demo/__init__.pyi', from: 4, to: 10, preview: expect.stringContaining('Twice.') },
    ])
    const [module] = engine.definition('import demo', 9)
    expect(module).toMatchObject({ path: 'demo/__init__.pyi', preview: expect.stringMatching(/^def double/) })
    const [builtin] = engine.definition('print(1)', 2)
    expect(builtin.path).toBe('vendored://stdlib/builtins.pyi')
    expect(builtin.preview).toContain('def print(')
    expect(engine.definition('# x', 2)).toEqual([])
  })

  it('offers fixes whose edits resolve the diagnostic', () => {
    const source = 'icon = "🌊"; print(Decimal(1))\r\nprint(icon)\r\n'
    const [diagnostic] = engine.check(source)
    expect(source.slice(diagnostic.from, diagnostic.to)).toBe('Decimal')
    expect(diagnostic.actions[0].title).toContain('decimal.Decimal')
    expect(diagnostic.actions.length).toBeGreaterThan(1)
    for (const { edits } of diagnostic.actions) {
      const fixed = apply(source, edits)
      expect(fixed).not.toBe(source)
      expect(engine.check(fixed)).toEqual([])
    }
    expect(engine.check('x =')[0].actions).toEqual([])
  })
})
