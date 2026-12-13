import { describe, it, expect } from 'vitest'
import type { Lockfile } from 'pyodide'
import { distributionURL, withTorch } from '../../src/distribution.js'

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
  it('rejects incompatible mirrors even when they already supply Torch', () => {
    for (const info of [{ abi_version: '2026_5' }, { python: '3.13.2' }]) {
      expect(() => withTorch({ ...withTorch(lock), info: { ...lock.info, ...info } })).toThrow('Expected Python 3.14')
    }
  })
})
