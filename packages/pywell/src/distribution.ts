import type { Lockfile, LockfilePackage } from 'pyodide'
import type { EnvironmentLock } from './protocol.js'

export const pythonVersion = '3.14'
const defaultIndex = 'https://cdn.jsdelivr.net/pyodide/v314.0.2/full/'
export const defaultTorch: string =
  'https://mmtftr.github.io/pyodide-pytorch/runtime/torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl'
/** Files that the Python worker loads before any package. */
export const runtimeFiles: readonly string[] = [
  'pyodide.mjs',
  'pyodide.asm.mjs',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
]

export function distributionURL(path: string = defaultIndex, base?: string): string {
  return new URL(path.endsWith('/') ? path : path + '/', base).href
}

export async function get(url: URL): Promise<Response> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Cannot load ${url.pathname} (HTTP ${response.status})`)
  return response
}

/** Load the package index from absolute URLs. */
export async function loadIndex(indexURL: string, torchURL?: string): Promise<Lockfile> {
  const response = await get(new URL('pyodide-lock.json', indexURL))
  return withTorch(await response.json(), torchURL)
}

function normalize(name: string): string {
  return name.replace(/[-_.]+/g, '-').toLowerCase()
}

/** Index keys of the named packages and everything they depend on. */
export function closure(index: Lockfile, names: readonly string[]): string[] {
  const keys = new Set(names.map(normalize))
  // A Set also visits entries added during iteration.
  for (const key of keys) {
    if (!Object.hasOwn(index.packages, key)) throw new Error(`${key} is not in the package index.`)
    for (const dependency of index.packages[key].depends) keys.add(normalize(dependency))
  }
  return [...keys]
}

/**
 * Expand names to every package they need. Accept index names only, because
 * Pyodide also takes wheel URLs, which have no pinned digest.
 */
export function pinnedPackages(index: Lockfile, names: readonly string[]): string[] {
  return closure(index, names).map((key) => index.packages[key].name)
}

/** Record exact pins and their dependencies. Equal inputs give equal JSON, whatever their order. */
export function resolveEnvironment(index: Lockfile, dependencies: Readonly<Record<string, string>>): EnvironmentLock {
  const pins = Object.entries(dependencies)
    .map(([name, version]) => [normalize(name), version] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const keys = closure(
    index,
    pins.map(([name]) => name),
  )
  for (const [name, version] of pins) {
    const available = index.packages[name].version
    if (version !== available) throw new Error(`Cannot pin ${name}==${version}. The package index has ${available}.`)
  }
  const packages = keys.sort().map((name) => {
    const { version, sha256, depends } = index.packages[name]
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error(`The package index has no SHA-256 for ${name}.`)
    return { name, version, sha256, depends: depends.map(normalize).sort() }
  })
  return {
    lockVersion: 1,
    python: pythonVersion,
    abi: index.info.abi_version,
    dependencies: Object.fromEntries(pins),
    packages,
  }
}

/** Reject an index that would load anything other than the locked packages. */
export function verifyEnvironment(index: Lockfile, locked: EnvironmentLock): EnvironmentLock {
  if (locked.lockVersion !== 1 || locked.python !== pythonVersion || locked.abi !== index.info.abi_version) {
    throw new Error(`Unsupported environment lock. Expected version 1 for Python ${pythonVersion} with ABI 2026_0.`)
  }
  const found = resolveEnvironment(index, locked.dependencies)
  const records = ({ packages }: EnvironmentLock) =>
    new Map(packages.map((item) => [item.name, JSON.stringify([item.version, item.sha256, item.depends])]))
  const before = records(locked)
  if (before.size !== locked.packages.length) throw new Error('Duplicate package in environment lock.')
  const after = records(found)
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
    (name) => before.get(name) !== after.get(name),
  )
  if (changed.length) throw new Error(`The package index does not match the lock for ${changed.join(', ')}.`)
  return found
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
    file_name: mirror ?? defaultTorch,
    sha256: '074e99919ddc271a0e955c90dac57a0aab5569db5bcf3ae0941b75e11b8a5e69',
  }
  return { ...lock, packages: { ...lock.packages, torch } }
}
