import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lockfile, LockfilePackage } from 'pyodide'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createMirror } from '../../../../scripts/mirror.js'
import { defaultTorch, runtimeFiles, withTorch } from '../../src/distribution.js'

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const cdn = 'https://cdn.jsdelivr.net/pyodide/v314.0.2/full/'
const entry = (name: string, depends: string[] = []): LockfilePackage => ({
  name,
  depends,
  version: '1.0',
  file_name: `${name}-1.0.whl`,
  sha256: sha256(name),
  package_type: 'package',
  install_dir: 'site',
  imports: [name],
})
const index: Lockfile = {
  info: { version: '314.0.2', abi_version: '2026_0', arch: 'wasm32', platform: 'emscripten_5_0_3', python: '3.14.0' },
  packages: {
    numpy: entry('numpy'),
    plot: entry('plot', ['numpy', 'Typing_Extensions']),
    sympy: entry('sympy'),
    'typing-extensions': entry('typing_extensions'),
  },
}

let root: string
let runtime: string
let output: string
let cache: string
// Each fake wheel contains its package name.
const network = vi.fn(async (url: URL) => new Response(basename(url.pathname).split('-')[0]))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pywell-mirror-'))
  runtime = join(root, 'pyodide')
  output = join(root, 'output')
  cache = join(root, 'cache')
  await mkdir(runtime)
  await mkdir(cache)
  for (const name of runtimeFiles) await writeFile(join(runtime, name), name)
  await writeFile(join(runtime, 'pyodide-lock.json'), JSON.stringify(index))
  await writeFile(join(runtime, 'package.json'), '{"version":"314.0.2"}')
  network.mockClear()
  vi.stubGlobal('fetch', network)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true })
})

const json = async (...path: string[]) => JSON.parse(await readFile(join(...path), 'utf8'))

describe('static mirror', () => {
  it('writes the runtime, the requested packages and their dependencies', async () => {
    const path = await createMirror({ output, runtime, packages: ['Plot'] })
    expect(network.mock.calls.map(([url]) => url.href).sort()).toEqual([
      cdn + 'numpy-1.0.whl',
      cdn + 'plot-1.0.whl',
      cdn + 'typing_extensions-1.0.whl',
    ])
    const { numpy, plot, 'typing-extensions': typing } = index.packages
    const lock = await json(path, 'pyodide-lock.json')
    expect(lock).toEqual({ info: index.info, packages: { numpy, plot, 'typing-extensions': typing } })

    const manifest = await json(path, 'manifest.json')
    const names = Object.keys(manifest.files)
    expect(names).toEqual([...runtimeFiles, numpy.file_name, plot.file_name, typing.file_name].sort())
    expect((await readdir(path)).sort()).toEqual([...names, 'manifest.json'].sort())
    for (const name of names) expect(sha256(await readFile(join(path, name)))).toBe(manifest.files[name])
    expect(await readdir(output)).toEqual([basename(path)])
  })

  it('gives equal contents one directory and reuses it without a download', async () => {
    const path = await createMirror({ output, runtime, packages: ['plot', 'sympy'] })
    network.mockClear()
    expect(await createMirror({ output, runtime, packages: ['sympy', 'numpy', 'plot'] })).toBe(path)
    expect(network).not.toHaveBeenCalled()
    const bare = await createMirror({ output, runtime })
    expect(basename(bare)).toMatch(/^pyodide-314\.0\.2-[a-f0-9]{16}$/)
    expect(bare).not.toBe(path)
    expect((await json(bare, 'pyodide-lock.json')).packages).toEqual({})
  })

  it('reads matching files from the cache and downloads the rest', async () => {
    await writeFile(join(cache, 'numpy-1.0.whl'), 'numpy')
    await createMirror({ output, runtime, cache, packages: ['plot'] })
    expect(network.mock.calls.map(([url]) => basename(url.pathname))).toEqual([
      'plot-1.0.whl',
      'typing_extensions-1.0.whl',
    ])
    expect(await readdir(cache)).toEqual(['numpy-1.0.whl'])
  })

  it('rejects wrong bytes from the cache or the network and leaves nothing behind', async () => {
    await writeFile(join(cache, 'numpy-1.0.whl'), '')
    await expect(createMirror({ output, runtime, cache, packages: ['plot'] })).rejects.toThrow(
      'Expected ' + sha256('numpy'),
    )
    expect(network).not.toHaveBeenCalled()
    network.mockResolvedValueOnce(new Response('tampered'))
    await expect(createMirror({ output, runtime, packages: ['numpy'] })).rejects.toThrow(
      cdn + 'numpy-1.0.whl has SHA-256',
    )
    network.mockResolvedValueOnce(new Response('numpy', { status: 404 }))
    await expect(createMirror({ output, runtime, packages: ['numpy'] })).rejects.toThrow('HTTP 404')
    expect(await readdir(output)).toEqual([])
  })

  it('downloads Torch from its own host and checks the pinned digest', async () => {
    const { torch } = withTorch(index).packages
    const result = createMirror({ output, runtime, packages: ['torch'] })
    await expect(result).rejects.toThrow(`Expected ${torch.sha256}`)
    expect(network.mock.calls.at(-1)?.[0].href).toBe(defaultTorch)
  })

  it('rejects an existing destination with changed, missing or unknown files', async () => {
    const path = await createMirror({ output, runtime, packages: ['numpy'] })
    const wheel = join(path, 'numpy-1.0.whl')
    const create = () => createMirror({ output, runtime, packages: ['numpy'] })
    await writeFile(wheel, 'changed')
    await expect(create()).rejects.toThrow('unknown files: numpy-1.0.whl.')
    await rm(wheel)
    await expect(create()).rejects.toThrow('unknown files: numpy-1.0.whl.')
    await writeFile(wheel, 'numpy')
    await writeFile(join(path, 'extra.txt'), '')
    await expect(create()).rejects.toThrow('unknown files: extra.txt.')
    await rm(join(path, 'extra.txt'))
    expect(await create()).toBe(path)
  })

  it('rejects unknown packages and another Pyodide version', async () => {
    await expect(createMirror({ output, runtime, packages: ['missing'] })).rejects.toThrow('not in the package index')
    await writeFile(join(runtime, 'package.json'), '{"version":"314.0.3"}')
    await expect(createMirror({ output, runtime })).rejects.toThrow('Pyodide 314.0.3 is installed')
  })
})
