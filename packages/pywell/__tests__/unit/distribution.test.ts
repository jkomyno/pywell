import { describe, it, expect } from 'vitest'
import type { Lockfile } from 'pyodide'
import { readFile } from 'node:fs/promises'
import {
  distributionURL,
  pinnedPackages,
  resolveEnvironment,
  verifyEnvironment,
  withTorch,
} from '../../src/distribution.js'

const lock: Lockfile = {
  info: { abi_version: '2026_0', python: '3.14.0', version: '314.0.2', platform: 'emscripten_5_0_3', arch: 'wasm32' },
  packages: {},
}
describe('runtime distribution', () => {
  it('uses Pyodide 314.0.2 or a host mirror', () => {
    const base = 'https://example.org/assets/worker.js'
    expect(distributionURL('/static/runtime', base)).toBe('https://example.org/static/runtime/')
    expect(distributionURL(undefined, base)).toContain('/v314.0.2/full/')
  })
  it('keeps the Torch digest and native dependencies on a mirror', () => {
    const file = 'https://example.org/torch.whl'
    const distribution = withTorch(lock, file)
    expect(distribution.packages.torch).toMatchObject({
      file_name: file,
      depends: ['numpy', 'typing-extensions', 'sympy'],
      imports: ['torch'],
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(distribution.packages.torch.sha256).toBe(withTorch(lock).packages.torch.sha256)
    expect(withTorch(distribution)).toBe(distribution)
    expect(lock.packages).toEqual({})
  })
  it('expands preloaded names to their dependencies and rejects anything outside the index', () => {
    const { torch } = withTorch(lock).packages
    const entry = (name: string, depends: string[] = []) => ({ ...torch, name, depends })
    const packages = {
      torch,
      numpy: entry('numpy'),
      sympy: entry('sympy', ['mpmath']),
      mpmath: entry('mpmath'),
      'typing-extensions': entry('typing_extensions'),
    }
    const index = { ...lock, packages }
    expect(pinnedPackages(index, [])).toEqual([])
    expect(pinnedPackages(index, ['Torch', 'numpy'])).toEqual([
      'torch',
      'numpy',
      'typing_extensions',
      'sympy',
      'mpmath',
    ])
    for (const name of ['missing', 'constructor', 'https://example.org/torch-2.13.0-py3-none-any.whl']) {
      expect(() => pinnedPackages(index, [name])).toThrow('not in the package index')
    }
  })
  it("locks and replays the documented pins against Pyodide's own index", async () => {
    const path = new URL('../../node_modules/pyodide/pyodide-lock.json', import.meta.url)
    const index = withTorch(JSON.parse(await readFile(path, 'utf8')))
    const locked = resolveEnvironment(index, { numpy: '2.4.3', torch: '2.13.0+pyodide314.0.2.r7' })
    expect(locked.packages.map(({ name }) => name)).toEqual(['mpmath', 'numpy', 'sympy', 'torch', 'typing-extensions'])
    expect(verifyEnvironment(index, JSON.parse(JSON.stringify(locked)))).toEqual(locked)
  })
  it('rejects incompatible mirrors even when they already supply Torch', () => {
    for (const info of [{ abi_version: '2026_5' }, { python: '3.13.2' }]) {
      expect(() => withTorch({ ...withTorch(lock), info: { ...lock.info, ...info } })).toThrow('Expected Python 3.14')
    }
  })
})
