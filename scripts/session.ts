// Shared by the runtime probes. Drive the SDK's emitted files from a page in Chrome.
import { strict as assert } from 'node:assert'
import { join } from 'node:path'

export const optimizers = ['adamw', 'sgd'] as const

const dist = join(import.meta.dir, '../packages/pywell/dist')

/** Serve a page that exposes `session`, and `start(options)` to replace it. */
export function serve() {
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/')
        return new Response(
          `<script type="module">
    import {createEnvironment,createPythonSession} from './index.js'
    window.createEnvironment=createEnvironment
    window.output=''
    window.start=options=>{
      window.session?.close()
      window.session=createPythonSession({...options,onOutput:e=>window.output+=e.text})
    }
    window.start()
  </script>`,
          { headers: { 'Content-Type': 'text/html' } },
        )
      if (!/^\/[a-z]+\.(js|py)$/.test(path)) return new Response(null, { status: 404 })
      return new Response(Bun.file(join(dist, path)))
    },
  })
}

/** Await one session operation. The page's clock measures it, so polling adds nothing to `elapsed`. */
export async function call(view: Bun.WebView, operation: string, timeoutMs = 130_000) {
  await view.evaluate(`(() => {
    window.output = ''
    window.result = null
    const start = performance.now();
    ${operation}.then(()=>window.result={elapsed:performance.now()-start},error=>window.result={error:String(error)})
  })()`)
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    await Bun.sleep(100)
    const result = await view.evaluate<{ elapsed: number } | { error: string } | null>('window.result')
    if (!result) continue
    if ('error' in result) throw new Error(result.error)
    return { elapsed: result.elapsed, output: await view.evaluate<string>('window.output') }
  }
  throw new Error('The Python worker failed to respond')
}

/** Check the progress events that reconstruct.py prints. */
export function verifyOptimizer(output: string) {
  const events: Array<{ type: string; step: number; loss: number }> = output
    .split('\n')
    .filter((line) => line.startsWith('@optimizer '))
    .map((line) => JSON.parse(line.slice(11)))
  const steps = events.filter((item) => item.type === 'step').length
  const final = events.filter((item) => item.type === 'checkpoint').at(-1)
  assert.equal(steps, 120)
  assert.ok(final)
  assert.equal(final.step, 120)
  assert(Number.isFinite(final.loss) && final.loss < 0.01)
  return { steps, loss: final.loss }
}
