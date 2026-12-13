import { describe, expect, it, vi } from 'vitest'
import { createPythonSession } from '../../src/index.js'
import type { Reply, Request } from '../../src/protocol.js'

class TestWorker extends EventTarget implements Worker {
  onmessage = null
  onerror = null
  onmessageerror = null
  terminate = vi.fn()
  requests: Request[] = []

  postMessage(request: Request): void {
    this.requests.push(request)
  }

  send(reply: Reply): void {
    this.dispatchEvent(new MessageEvent('message', { data: reply }))
  }
}

describe('createPythonSession', () => {
  it('creates one worker lazily and serializes installs and runs with their original inputs', async () => {
    const worker = new TestWorker()
    const createWorker = vi.fn(() => worker)
    const mirrors = { indexURL: '/python/', torchURL: '/torch.whl' }
    const session = createPythonSession({ createWorker, python: '3.15', ...mirrors })
    expect(createWorker).not.toHaveBeenCalled()
    const setup = session.run('count = 1')
    const packages = ['numpy']
    const install = session.install(packages)
    packages.push('matplotlib')
    const run = session.run('print(count)')
    expect(worker.requests).toEqual([
      expect.objectContaining({ type: 'run', source: 'count = 1', python: '3.15', ...mirrors }),
    ])
    worker.send({ id: worker.requests[0].id, type: 'done' })
    await setup
    expect(worker.requests).toHaveLength(2)
    expect(worker.requests[1]).toMatchObject({ type: 'install', requirements: ['numpy'], python: '3.15', ...mirrors })
    worker.send({ id: worker.requests[1].id, type: 'done' })
    await install
    expect(worker.requests[2]).toMatchObject({ type: 'run', source: 'print(count)' })
    worker.send({ id: worker.requests[2].id, type: 'done' })
    await run
    expect(createWorker).toHaveBeenCalledOnce()
    session.close()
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
})
