import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEnvironment } from '../../src/index.js'
import { TestWorker } from './test-worker.js'

const entry = (name: string, version: string, depends: string[] = []) => ({
  name,
  version,
  depends,
  package_type: 'package',
  install_dir: 'site',
  imports: [name],
  file_name: name + '.whl',
  sha256: Buffer.from(name.padEnd(32)).toString('hex'),
})
const torch = '2.13.0+pyodide314.0.2.r7'
const dependencies = { torch, numpy: '2.4.3' }

let index: { info: object; packages: Record<string, ReturnType<typeof entry>> }
let workers: TestWorker[]
const createWorker = () => {
  const worker = new TestWorker()
  workers.push(worker)
  return worker
}
const request = vi.fn(async (_url: URL) => Response.json(index))

beforeEach(() => {
  workers = []
  index = {
    info: { abi_version: '2026_0', arch: 'wasm32', python: '3.14.0' },
    packages: {
      sympy: entry('sympy', '1.14.0', ['mpmath']),
      numpy: entry('numpy', '2.4.3'),
      mpmath: entry('mpmath', '1.4.1'),
      'typing-extensions': entry('typing_extensions', '4.15.0'),
    },
  }
  request.mockClear()
  vi.stubGlobal('fetch', request)
})
afterEach(() => void vi.unstubAllGlobals())

describe('createEnvironment', () => {
  it('locks exact pins and their dependencies in a stable order without starting Python', async () => {
    const lock = await createEnvironment({ dependencies, createWorker }).lock()
    expect(lock.packages.map(({ name, version }) => [name, version])).toEqual([
      ['mpmath', '1.4.1'],
      ['numpy', '2.4.3'],
      ['sympy', '1.14.0'],
      ['torch', torch],
      ['typing-extensions', '4.15.0'],
    ])
    expect(lock.packages[3].sha256).toMatch(/^074e9991/)
    index.packages = Object.fromEntries(Object.entries(index.packages).reverse())
    const reordered = createEnvironment({ dependencies: { NumPy: '2.4.3', Torch: torch } })
    expect(JSON.stringify(await reordered.lock())).toBe(JSON.stringify(lock))
    expect(workers).toHaveLength(0)
  })

  it('rejects ranges, other versions, unknown packages and records without a digest', async () => {
    for (const [name, version] of [
      ['numpy', '>=2'],
      ['numpy', '2.4.4'],
      ['absent', '1.0'],
    ]) {
      const environment = createEnvironment({ dependencies: { [name]: version } })
      await expect(environment.lock()).rejects.toThrow(/package index/)
    }
    index.packages.mpmath.sha256 = ''
    await expect(createEnvironment({ dependencies }).lock()).rejects.toThrow('SHA-256 for mpmath')
    expect(() => createEnvironment({})).toThrow(/either/)
  })

  it('rejects duplicate records in supplied locks', async () => {
    const lock = await createEnvironment({ dependencies }).lock()
    lock.packages.push(lock.packages[0])
    await expect(createEnvironment({ lock }).lock()).rejects.toThrow(/Duplicate package/)
  })

  it('replays a JSON lock only if every transitive record still matches', async () => {
    const lock = JSON.parse(JSON.stringify(await createEnvironment({ dependencies }).lock()))
    await expect(createEnvironment({ lock }).lock()).resolves.toEqual(lock)
    const changes = [
      () => (index.packages.mpmath.sha256 = 'f'.repeat(64)),
      () => (index.packages.mpmath.version = '1.5.0'),
      () => (index.packages.numpy.depends = ['mpmath']),
      () => (index.packages.sympy.depends = []),
    ]
    const original = structuredClone(index)
    for (const change of changes) {
      index = structuredClone(original)
      change()
      const environment = createEnvironment({ lock, createWorker })
      await expect(environment.prepare()).rejects.toThrow('does not match the lock')
    }
    await expect(createEnvironment({ lock: { ...lock, lockVersion: 2 } }).lock()).rejects.toThrow('Unsupported')
    expect(workers).toHaveLength(0)
  })

  it('hands over the prepared session first, then independent ones with the same lock', async () => {
    const onStatus = vi.fn()
    const environment = createEnvironment({ dependencies, createWorker, onStatus })
    const ready = environment.prepare()
    const lock = await environment.lock()
    await vi.waitFor(() => expect(workers).toHaveLength(1))
    const [{ id }] = workers[0].requests
    expect(workers[0].requests).toMatchObject([{ type: 'prepare', lock }])
    workers[0].send({ id, type: 'status', message: 'Loading' })
    expect(onStatus).toHaveBeenCalledExactlyOnceWith('Loading')
    workers[0].send({ id, type: 'done' })
    await ready

    const onOutput = vi.fn()
    const first = await environment.createSession({ onOutput })
    const second = await environment.createSession()
    const run = first.run('print(1)')
    const other = second.run('print(2)')
    expect(workers).toHaveLength(2)
    expect(workers[0].requests[1]).toMatchObject({ type: 'run', source: 'print(1)', lock })
    expect(workers[1].requests).toMatchObject([{ type: 'run', source: 'print(2)', lock }])
    workers[0].send({ id: workers[0].requests[1].id, type: 'output', stream: 'stdout', text: '1\n' })
    expect(onOutput).toHaveBeenCalledExactlyOnceWith({ stream: 'stdout', text: '1\n' })
    first.close()
    await expect(run).rejects.toThrow(/closed/)
    expect(workers[1].terminate).not.toHaveBeenCalled()
    second.close()
    await expect(other).rejects.toThrow(/closed/)
    expect(request).toHaveBeenCalledOnce()
  })

  it('retries a failed index request and closes only the unclaimed session', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 503 }))
    const environment = createEnvironment({ dependencies, createWorker })
    await expect(environment.lock()).rejects.toThrow('503')
    const claimed = await environment.createSession()
    void claimed.prepare()
    const ready = environment.prepare()
    await vi.waitFor(() => expect(workers).toHaveLength(2))
    environment.close()
    await expect(ready).rejects.toThrow(/closed/)
    expect(workers[1].terminate).toHaveBeenCalledOnce()
    expect(workers[0].terminate).not.toHaveBeenCalled()
    await expect(environment.createSession()).rejects.toThrow(/closed/)
    workers[0].send({ id: workers[0].requests[0].id, type: 'done' })
    claimed.close()
  })
})
