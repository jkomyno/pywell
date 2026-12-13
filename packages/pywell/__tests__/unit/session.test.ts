import { describe, expect, it, vi } from 'vitest'
import { createPythonSession } from '../../src/index.js'
import { TestWorker } from './test-worker.js'

describe('createPythonSession', () => {
  it('creates one worker lazily and serializes installs and runs with their original inputs', async () => {
    const worker = new TestWorker()
    const createWorker = vi.fn(() => worker)
    const mirrors = { indexURL: '/python/', torchURL: '/torch.whl' }
    const session = createPythonSession({ createWorker, ...mirrors })
    expect(createWorker).not.toHaveBeenCalled()
    const setup = session.run('count = 1')
    const packages = ['numpy']
    const install = session.install(packages)
    packages.push('matplotlib')
    const run = session.run('print(count)')
    expect(worker.requests).toEqual([expect.objectContaining({ type: 'run', source: 'count = 1', ...mirrors })])
    worker.send({ id: worker.requests[0].id, type: 'done' })
    await setup
    expect(worker.requests).toHaveLength(2)
    expect(worker.requests[1]).toMatchObject({ type: 'install', requirements: ['numpy'], ...mirrors })
    worker.send({ id: worker.requests[1].id, type: 'done' })
    await install
    expect(worker.requests[2]).toMatchObject({ type: 'run', source: 'print(count)' })
    worker.send({ id: worker.requests[2].id, type: 'done' })
    await run
    expect(createWorker).toHaveBeenCalledOnce()
    session.close()
  })

  it('prepares in queue order and gives every replacement worker the original preload list', async () => {
    const first = new TestWorker()
    const second = new TestWorker()
    const createWorker = vi.fn(() => second).mockReturnValueOnce(first)
    const preload = ['torch']
    const session = createPythonSession({ createWorker, preload, torchURL: '/torch.whl' })
    preload.push('matplotlib')
    expect(createWorker).not.toHaveBeenCalled()
    const ready = session.prepare()
    const run = session.run('import torch')
    expect(first.requests).toEqual([
      expect.objectContaining({ type: 'prepare', preload: ['torch'], torchURL: '/torch.whl' }),
    ])
    expect(first.requests[0]).not.toHaveProperty('source')
    first.send({ id: first.requests[0].id, type: 'done' })
    await ready
    expect(first.requests[1]).toMatchObject({ type: 'run', source: 'import torch' })
    session.reset()
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    expect(createWorker).toHaveBeenCalledOnce()
    const next = session.run('pass')
    expect(second.requests[0]).toMatchObject({ type: 'run', preload: ['torch'], torchURL: '/torch.whl' })
    second.send({ id: second.requests[0].id, type: 'done' })
    await next
    session.close()
    await expect(session.prepare()).rejects.toThrow(/closed/)
  })

  it('queues project installs and namespace resets on the same worker', async () => {
    const worker = new TestWorker()
    const session = createPythonSession({ createWorker: () => worker })
    const pyproject = '[project]\ndependencies = ["humanize==4.12.3"]'
    const jobs = [session.run('x = 1'), session.clearGlobals(), session.installProject(pyproject)]
    for (const [index, job] of jobs.entries()) {
      expect(worker.requests).toHaveLength(index + 1)
      worker.send({ id: worker.requests[index].id, type: 'done' })
      await job
    }
    expect(worker.requests).toMatchObject([{ type: 'run' }, { type: 'clear' }, { type: 'project', pyproject }])
    expect(worker.terminate).not.toHaveBeenCalled()
    session.close()
  })

  it('times out a stalled preparation and discards the jobs behind it', async () => {
    vi.useFakeTimers()
    try {
      const worker = new TestWorker()
      const session = createPythonSession({ createWorker: () => worker, timeoutMs: 80 })
      const ready = session.prepare()
      const run = session.run('pass')
      expect(worker.requests[0].preload).toBeUndefined()
      vi.advanceTimersByTime(80)
      await expect(ready).rejects.toMatchObject({ name: 'TimeoutError' })
      await expect(run).rejects.toMatchObject({ name: 'TimeoutError' })
      expect(worker.terminate).toHaveBeenCalledOnce()
      expect(worker.requests).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('forwards events for the active job and keeps the interpreter after a Python exception', async () => {
    const worker = new TestWorker()
    const onStatus = vi.fn()
    const onFiles = vi.fn()
    const onFigure = vi.fn()
    const onOutput = vi.fn()
    const session = createPythonSession({ createWorker: () => worker, onStatus, onFiles, onFigure, onOutput })
    const run = session.run('raise ValueError()')
    const next = session.run('print(1)')
    const { id } = worker.requests[0]
    const png = new Uint8Array([137, 80, 78, 71])
    const files = { 'pkg/__init__.pyi': 'value: int' }
    worker.send({ type: 'status', id, message: 'Loading' })
    worker.send({ type: 'files', id, files })
    worker.send({ type: 'figure', id, png })
    worker.send({ type: 'output', id, stream: 'stderr', text: 'oops\n' })
    worker.send({ type: 'error', id, message: 'ValueError' })
    await expect(run).rejects.toThrow('ValueError')
    worker.send({ type: 'output', id, stream: 'stdout', text: 'late' })
    const second = worker.requests[1].id
    worker.send({ type: 'output', id: second, stream: 'stdout', text: '1\n' })
    worker.send({ type: 'done', id: second })
    await next
    expect(onOutput.mock.calls).toEqual([[{ stream: 'stderr', text: 'oops\n' }], [{ stream: 'stdout', text: '1\n' }]])
    expect(onFiles).toHaveBeenCalledExactlyOnceWith(files)
    expect(onFigure).toHaveBeenCalledExactlyOnceWith(png)
    expect(onStatus).toHaveBeenCalledExactlyOnceWith('Loading')
    expect(worker.terminate).not.toHaveBeenCalled()
    session.close()
  })

  it.each(['reset', 'close', 'error', 'messageerror'] as const)('discards the entire queue on %s', async (failure) => {
    const first = new TestWorker()
    const second = new TestWorker()
    const createWorker = vi.fn(() => second).mockReturnValueOnce(first)
    const session = createPythonSession({ createWorker })
    const install = session.install(['numpy'])
    const run = session.run('import numpy')
    if (failure === 'close' || failure === 'reset') session[failure]()
    else first.dispatchEvent(new Event(failure))
    await expect(install).rejects.toThrow()
    await expect(run).rejects.toThrow()
    expect(first.requests).toHaveLength(1)
    expect(first.terminate).toHaveBeenCalledOnce()
    expect(createWorker).toHaveBeenCalledOnce()
    if (failure === 'close') {
      session.reset()
      await expect(session.run('print(1)')).rejects.toThrow(/closed/)
      await expect(session.install(['numpy'])).rejects.toThrow(/closed/)
      expect(createWorker).toHaveBeenCalledOnce()
    } else {
      const next = session.run('print(1)')
      first.dispatchEvent(new Event('error'))
      second.send({ type: 'done', id: second.requests[0].id })
      await next
      expect(second.terminate).not.toHaveBeenCalled()
    }
    session.close()
  })

  it('times only the active job and replaces the interpreter after a timeout', async () => {
    vi.useFakeTimers()
    try {
      const first = new TestWorker()
      const second = new TestWorker()
      const session = createPythonSession({
        createWorker: vi.fn(() => second).mockReturnValueOnce(first),
        timeoutMs: 80,
      })
      const install = session.install(['numpy'])
      const run = session.run('while True: pass')
      const pending = session.run('import numpy')
      vi.advanceTimersByTime(79)
      first.send({ id: first.requests[0].id, type: 'done' })
      await install
      vi.advanceTimersByTime(79)
      expect(first.terminate).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      await expect(run).rejects.toMatchObject({ name: 'TimeoutError' })
      await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
      expect(first.requests).toHaveLength(2)
      expect(first.terminate).toHaveBeenCalledOnce()

      const next = session.run('print(1)')
      second.send({ id: second.requests[0].id, type: 'done' })
      await next
      vi.advanceTimersByTime(80)
      expect(second.terminate).not.toHaveBeenCalled()
      session.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('can retry when worker creation or posting a message fails', async () => {
    const broken = new TestWorker()
    const worker = new TestWorker()
    broken.postMessage = () => {
      throw new Error('post failed')
    }
    const createWorker = vi
      .fn(() => worker)
      .mockImplementationOnce(() => {
        throw new Error('startup failed')
      })
      .mockReturnValueOnce(broken)
    const session = createPythonSession({ createWorker })
    await expect(session.run('pass')).rejects.toThrow('startup failed')
    await expect(session.run('pass')).rejects.toThrow('post failed')
    expect(broken.terminate).toHaveBeenCalledOnce()
    const retry = session.run('pass')
    worker.send({ id: worker.requests[0].id, type: 'done' })
    await retry
    session.close()
  })

  it('never executes submitted source if the worker factory closes the session', async () => {
    const worker = new TestWorker()
    const session = createPythonSession({
      createWorker() {
        session.close()
        return worker
      },
    })
    await expect(session.run('pass')).rejects.toThrow(/closed/)
    expect(worker.requests).toHaveLength(0)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })
})
