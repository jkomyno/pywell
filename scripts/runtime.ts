// Measure the execution worker alone, with the SDK served from its emitted files.
import { strict as assert } from 'node:assert'
import { join } from 'node:path'

const script = process.argv[2]
const optimizer = script ? await Bun.file(script).text() : undefined
const dist = join(import.meta.dir, '../packages/pywell/dist')
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/')
      return new Response(
        `<script type="module">
    import {createPythonSession} from './index.js'
    window.output=''
    window.session=createPythonSession({onOutput:e=>window.output+=e.text})
  </script>`,
        { headers: { 'Content-Type': 'text/html' } },
      )
    if (!/^\/[a-z]+\.(js|py)$/.test(path)) return new Response(null, { status: 404 })
    return new Response(Bun.file(join(dist, path)))
  },
})
try {
  await using view = new Bun.WebView({ backend: 'chrome' })
  await view.navigate(server.url.href)
  async function run(source: string): Promise<string> {
    await view.evaluate(`(() => {
      window.output = ''
      window.result = null
      session.run(${JSON.stringify(source)}).then(()=>window.result={ok:true},error=>window.result={error:String(error)})
    })()`)
    for (let i = 0; i < 1300; i++) {
      await Bun.sleep(100)
      const result = await view.evaluate<{ ok?: boolean; error?: string } | null>('window.result')
      if (!result) continue
      assert.ok(result.ok, result.error ?? 'Execution failed')
      return view.evaluate<string>('window.output')
    }
    throw new Error('The Python worker failed to respond')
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
    for (const method of ['adamw', 'sgd']) {
      await run(`import os;os.environ['PYTORCH_PLAYGROUND_OPTIMIZER']='${method}'`)
      const events: Array<{ type: string; step: number; loss: number }> = (await run(optimizer))
        .split('\n')
        .filter((line) => line.startsWith('@optimizer '))
        .map((line) => JSON.parse(line.slice(11)))
      const steps = events.filter((item) => item.type === 'step')
      const final = events.filter((item) => item.type === 'checkpoint').at(-1)
      assert.equal(steps.length, 120)
      assert.ok(final)
      assert.equal(final.step, 120)
      assert(Number.isFinite(final.loss) && final.loss < 0.01)
      console.log(method, steps.length, 'steps, final loss', final.loss)
    }
  }
  await run('import matplotlib.pyplot as plt; plt.plot([1,2,1]); plt.show()')
  assert((await measure('Matplotlib')).some((name) => name.startsWith('matplotlib-')))
  await view.evaluate('window.session.close()')
} finally {
  server.stop(true)
}
