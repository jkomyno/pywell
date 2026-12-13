import type { Lockfile, LockfilePackage } from 'pyodide'
import type { Request } from './protocol.js'

const versions = { '3.14': '314.0.2', '3.15': '315.0.0a3' } as const
const torchWheel = 'torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl'

export function distributionURL(
  { python = '3.14', indexURL }: Pick<Request, 'python' | 'indexURL'>,
  base: string,
): string {
  const path = indexURL ?? `https://cdn.jsdelivr.net/pyodide/v${versions[python]}/full/`
  return new URL(path.endsWith('/') ? path : path + '/', base).href
}

/** Use Pyodide's regular import discovery, dependency ordering and SHA-256 verification for Torch. */
export function withTorch(lock: Lockfile, mirror?: string): Lockfile {
  if (lock.info.abi_version !== '2026_0' || !lock.info.python.startsWith('3.14.') || lock.packages.torch) return lock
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
