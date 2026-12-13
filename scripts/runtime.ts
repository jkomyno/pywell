// Measure the execution worker alone, with the SDK served from its emitted files.
import { strict as assert } from 'node:assert'
import { call, optimizers, serve, verifyOptimizer } from './session.js'

const script = process.argv[2]
const optimizer = script ? await Bun.file(script).text() : undefined
const server = serve()
try {
  await using view = new Bun.WebView({ backend: 'chrome' })
  await view.navigate(server.url.href)
  async function run(source: string): Promise<string> {
    return (await call(view, `session.run(${JSON.stringify(source)})`)).output
  }
  let wheelBytes: number | undefined
  async function measure(stage: string) {
    const output = await run(`import json
from js import performance
print(json.dumps([[r.name, r.encodedBodySize]
                  for r in performance.getEntriesByType("resource")]))`)
    const rows: [string, number][] = JSON.parse(output)
    assert(rows.length > 0)
    const names: string[] = []
    let total = 0
    for (const [url, size] of rows) {
      const asset = new URL(url)
      const name = asset.pathname.split('/').at(-1) ?? ''
      names.push(name)
      // GitHub Pages omits Timing-Allow-Origin. Use the published length for
      // this one wheel, never the length of an unrelated opaque response.
      if (!size && asset.origin === 'https://mmtftr.github.io' && name.startsWith('torch-')) {
        if (!wheelBytes) {
          const response = await fetch(asset, { method: 'HEAD', signal: AbortSignal.timeout(15000) })
          assert(response.ok)
          wheelBytes = Number(response.headers.get('content-length'))
          assert(wheelBytes > 0)
          console.log('Torch wheel size from HTTP HEAD:', wheelBytes, 'bytes')
        }
        total += wheelBytes
      } else {
        assert(size > 0, 'Missing resource size for ' + name)
        total += size
      }
    }
    console.log(stage, rows.length, 'resources,', (total / 1048576).toFixed(2), 'MiB cumulative response bodies')
    return names
  }
  console.log((await run('import sys;print(sys.version)')).trim())
  const base = await measure('Python')
  assert(!base.some((name) => /^(torch|numpy|matplotlib)-/.test(name)))
  assert.equal((await run('import numpy as np;print(np.arange(5).sum())')).trim(), '10')
  const numpy = await measure('NumPy')
  assert(numpy.some((name) => name.startsWith('numpy-')))
  assert(!numpy.some((name) => /^(torch|matplotlib)-/.test(name)))
  console.log(
    (
      await run(`import torch
x = torch.tensor(3., requires_grad=True)
x.square().backward()
assert x.grad.item() == 6
torch.optim.AdamW([x]).step()
print(torch.__version__)`)
    ).trim(),
  )
  const torch = await measure('Torch')
  assert(torch.some((name) => name.startsWith('torch-')))
  assert(!torch.some((name) => name.startsWith('matplotlib-')))
  if (optimizer) {
    for (const method of optimizers) {
      await run(`import os;os.environ['PYTORCH_PLAYGROUND_OPTIMIZER']='${method}'`)
      const { steps, loss } = verifyOptimizer(await run(optimizer))
      console.log(method, steps, 'steps, final loss', loss)
    }
  }
  await run('import matplotlib.pyplot as plt; plt.plot([1,2,1]); plt.show()')
  assert((await measure('Matplotlib')).some((name) => name.startsWith('matplotlib-')))
  await view.evaluate('window.session.close()')
} finally {
  server.stop(true)
}
