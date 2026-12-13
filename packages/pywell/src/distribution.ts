import type { Lockfile, LockfilePackage } from 'pyodide'

export const pythonVersion = '3.14'
const defaultIndex = 'https://cdn.jsdelivr.net/pyodide/v314.0.2/full/'
const torchWheel = 'torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl'

export function distributionURL(path: string = defaultIndex, base: string): string {
  return new URL(path.endsWith('/') ? path : path + '/', base).href
}

/** Use Pyodide's regular import discovery, dependency ordering and SHA-256 verification for Torch. */
export function withTorch(lock: Lockfile, mirror?: string): Lockfile {
  const { abi_version, arch, python } = lock.info
  if (abi_version !== '2026_0' || arch !== 'wasm32' || !python.startsWith(pythonVersion + '.')) {
    throw new Error(`Incompatible package index. Expected Python ${pythonVersion} for wasm32 with ABI 2026_0.`)
  }
  if (lock.packages.torch) return lock
  const torch: LockfilePackage = {
    name: 'torch',
    version: '2.13.0+pyodide314.0.2.r7',
    package_type: 'package',
    install_dir: 'site',
    imports: ['torch'],
    depends: ['numpy', 'typing-extensions', 'sympy'],
    file_name: mirror ?? 'https://mmtftr.github.io/pyodide-pytorch/runtime/' + torchWheel,
    sha256: '074e99919ddc271a0e955c90dac57a0aab5569db5bcf3ae0941b75e11b8a5e69',
  }
  return { ...lock, packages: { ...lock.packages, torch } }
}
