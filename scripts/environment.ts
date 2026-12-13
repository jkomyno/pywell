// Exercise locked environments and warm reuse with the SDK's emitted worker in Chrome.
import { strict as assert } from 'node:assert'
import { call, serve } from './session.js'

const server = serve()
try {
  await using view = new Bun.WebView({ backend: 'chrome' })
  await view.navigate(server.url.href)
  const perform = (code: string) => call(view, `(async()=>{${code}})()`)
  const run = async (session: string, source: string) =>
    (await perform(`await ${session}.run(${JSON.stringify(source)})`)).output.trim()

  await perform(`
    window.events = {onOutput: e => window.output += e.text}
    window.env = createEnvironment({dependencies: {numpy: '2.4.3'}})
    await env.prepare()
    window.first = await env.createSession(events)
    window.second = await env.createSession(events)`)
  await run('first', 'import numpy\nnumpy.marker = value = 1\nclass Item: pass\nitem = Item()')
  await perform('await first.clearGlobals()')
  const reused = await run(
    'first',
    `assert __name__ == '__main__' and not {'numpy', 'value', 'Item', 'item'} & set(globals())
import pickle, numpy
assert numpy.marker == 1
class Item: pass
assert type(pickle.loads(pickle.dumps(Item()))) is Item
print(numpy.__version__)`,
  )
  assert.equal(reused, '2.4.3')
  await run('second', 'import numpy\nassert not hasattr(numpy, "marker")')
  console.log('Verified warm reuse, a fresh __main__ and independent sessions')

  await perform(
    `await first.installProject(${JSON.stringify(`[project]
name = "demo"
version = "1.0"
requires-python = ">=3.14"
dependencies = ["numpy==2.4.3", "humanize==4.12.3"]
`)})`,
  )
  assert.equal(await run('first', 'import humanize\nprint(humanize.intword(2500000))'), '2.5 million')
  await assert.rejects(
    perform(`await first.installProject('[project]\\nrequires-python = ">=3.16"')`),
    /requires Python >=3\.16/,
  )
  console.log('Verified pyproject.toml dependencies')

  await perform(`
    const lock = JSON.parse(JSON.stringify(await env.lock()))
    window.replay = await createEnvironment({lock}).createSession(events)
    lock.packages[0].sha256 = '0'.repeat(64)
    window.changed = createEnvironment({lock})`)
  assert.equal(await run('replay', 'import numpy\nprint(numpy.arange(5).sum())'), '10')
  await assert.rejects(perform('await changed.prepare()'), /does not match the lock for numpy/)
  console.log('Verified lock replay and rejection of a changed digest')
  await perform('for (const session of [first, second, replay]) session.close()')
} finally {
  server.stop(true)
}
