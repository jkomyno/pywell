// Compare elapsed time for the lazy default and preloaded Torch, using the original reconstruct.py.
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { call, optimizers, serve, verifyOptimizer } from './session.js'

const script = process.argv[2]
if (!script) throw new Error('Usage: pnpm measure:startup path/to/reconstruct.py')
const source = await Bun.file(script).text()
const timeoutMs = 300_000
const server = serve()
const ms = (value: number) => `${value.toFixed(0)} ms`

async function measure(preload: boolean, method: (typeof optimizers)[number]) {
  // Chrome reads its profile directory at launch, so each cold sample needs its own process.
  const directory = await mkdtemp(join(tmpdir(), 'pywell-benchmark-'))
  try {
    await using view = new Bun.WebView({ backend: { type: 'chrome', url: false }, dataStore: { directory } })
    await view.navigate(server.url.href)
    await view.evaluate(`window.start(${JSON.stringify({ timeoutMs, preload: preload ? ['torch'] : undefined })})`)
    const perform = (operation: string) => call(view, operation, timeoutMs + 10_000)
    const run = (code: string) => perform(`session.run(${JSON.stringify(code)})`)

    async function inspect() {
      const { output } = await run(`import json, sys
from js import performance
print(json.dumps({"imported": "torch" in sys.modules, "marked": "benchmark_marker" in globals(), "requests": [
    r.duration for r in performance.getEntriesByType("resource") if r.name.split("/")[-1].startswith("torch-")]}))`)
      const state: { imported: boolean; marked: boolean; requests: number[] } = JSON.parse(output)
      return state
    }

    async function sample(stage: 'cold' | 'warm' | 'cached') {
      const { elapsed: prepare } = await perform('session.prepare()')
      const warm = stage === 'warm'
      let clear = 0
      if (warm) {
        assert((await inspect()).marked)
        clear = (await perform('session.clearGlobals()')).elapsed
      }
      const before = await inspect()
      assert(!before.marked)
      assert.equal(before.imported, warm)
      assert.equal(before.requests.length, warm || preload ? 1 : 0)
      await run(`import os;os.environ['PYTORCH_PLAYGROUND_OPTIMIZER']='${method}';benchmark_marker=1`)
      const { elapsed: optimizer, output } = await run(source)
      const { steps, loss } = verifyOptimizer(output)
      const { requests } = await inspect()
      assert.equal(requests.length, 1)
      console.log(
        `${preload ? 'preload' : 'lazy'} ${method} ${stage}:`,
        `prepare ${ms(prepare)}, optimizer ${ms(optimizer)}, total ${ms(prepare + clear + optimizer)},`,
        warm ? `clearGlobals ${clear.toFixed(1)} ms,` : `Torch request ${ms(requests[0])},`,
        `${steps} steps, final loss ${loss}`,
      )
    }

    await sample('cold')
    await sample('warm')
    await view.evaluate('window.session.reset()')
    await sample('cached')
    await view.evaluate('window.session.close()')
  } finally {
    Bun.WebView.closeAll()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

try {
  for (const method of optimizers) {
    for (const preload of [false, true]) await measure(preload, method)
  }
} finally {
  server.stop(true)
}
