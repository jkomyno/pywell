import { vi } from 'vitest'
import type { Reply, Request } from '../../src/protocol.js'

export class TestWorker extends EventTarget implements Worker {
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
