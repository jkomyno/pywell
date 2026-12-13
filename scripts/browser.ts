// Exercise the built consumer, including Vite's nested worker and Wasm URLs.
import assert from 'node:assert/strict'
import { join } from 'node:path'

const dist = join(import.meta.dir, '../apps/playground/dist')
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname
    const file = Bun.file(join(dist, path === '/' ? 'index.html' : path))
    return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 })
  },
})

try {
  await using view = new Bun.WebView({ backend: 'chrome', width: 1280, height: 850 })
  const evaluate = (code: string) => view.evaluate(`(()=>{${code}})()`)
  async function wait(condition: string, timeout = 15000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      if (await view.evaluate(condition)) return
      await Bun.sleep(100)
    }
    throw new Error(
      `Timed out waiting for ${condition}. ${await view.evaluate('document.body.innerText.slice(-1000)')}`,
    )
  }
  async function select(id: string, value: string) {
    await evaluate(
      `const input=document.getElementById('${id}'); input.value='${value}'; input.dispatchEvent(new Event('change'))`,
    )
  }
  async function edit(text: string) {
    await evaluate(
      `const doc=document.querySelector('.cm-content');doc.focus();document.execCommand('selectAll');document.execCommand('insertText',false,${JSON.stringify(text)})`,
    )
    await wait(`document.querySelector('.cm-content').textContent.includes(${JSON.stringify(text.split('\n')[0])})`)
  }
  async function run(expect: RegExp, button = 'run') {
    await view.click('#' + button)
    await wait("['success','error'].includes(document.getElementById('status').dataset.state)", 130000)
    const output = await view.evaluate<string>("document.getElementById('output').innerText")
    assert.equal(await view.evaluate("document.getElementById('status').dataset.state"), 'success', output)
    assert.match(output, expect)
  }
  await view.navigate(server.url.href)
  await wait("document.querySelector('.cm-content')?.textContent.includes('celsius')")
  await run(/Average: 17\.6°C/)
  assert.equal(await view.evaluate("document.querySelector('#checks').dataset.state"), 'idle')
  await view.click('#checks')
  await wait("document.querySelector('#checks').dataset.state==='ready'")
  await select('example', 'error')
  await wait("document.querySelector('#checks').dataset.state==='issues'")
  await view.click('#checks')
  await wait("document.querySelector('.cm-panel-lint')?.innerText.includes('int')")
  await edit('number = 42\nprint(number)')
  await wait("document.querySelector('#checks').dataset.state==='ready'")
  await evaluate(
    `const node=document.querySelector('.cm-content');node.focus();getSelection().collapse(node.querySelector('.cm-line').firstChild.firstChild,1)`,
  )
  await Bun.sleep(100)
  await view.click('#inspect')
  await wait("document.querySelector('.type-info')?.textContent.includes('42')")
  console.log('Verified Python output, live diagnostics and inferred type')

  const press = (key: string, code: number) =>
    evaluate(
      `document.querySelector('.cm-content').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',keyCode:${code},bubbles:true,cancelable:true}))`,
    )
  const content = (text: string) => wait(`document.querySelector('.cm-content').textContent==='${text}'`)
  await edit('Path')
  await wait("document.querySelector('.cm-tooltip-autocomplete li[aria-selected]')?.textContent.includes('pathlib')")
  // CodeMirror ignores Enter for a moment after the list opens.
  await Bun.sleep(150)
  await press('Enter', 13)
  await content('from pathlib import PathPath')
  await edit('max(1,')
  await wait("document.querySelector('.signature-help mark')?.textContent.startsWith('arg2')")
  await press('Escape', 27)
  await edit('def greet(): ...\n\ngreet')
  await press('F12', 123)
  await wait("document.querySelector('#position').textContent==='Ln 1, Col 10'")
  await edit('print')
  await wait("Boolean(document.querySelector('.cm-tooltip-autocomplete'))")
  await press('F12', 123)
  await wait("document.querySelector('.definition')?.textContent.includes('stdlib/builtins.pyi')")
  assert.equal(await view.evaluate("document.querySelector('.cm-tooltip-autocomplete')"), null)
  const action = (text: string) =>
    `[...document.querySelectorAll('.cm-panel-lint .cm-diagnosticAction')].find(x=>x.textContent.includes('${text}'))`
  async function apply(text: string) {
    await wait("document.querySelector('#checks').dataset.state==='issues'")
    await view.click('#checks')
    await wait(`Boolean(${action(text)})`)
    await evaluate(`${action(text)}.click()`)
  }
  await edit('print(Decimal(1))')
  await apply('decimal.Decimal')
  await content('from decimal import Decimalprint(Decimal(1))')
  await wait("document.querySelector('#checks').dataset.state==='ready'")
  console.log('Verified completion imports, signature help, definitions and quick fixes')
  await evaluate("document.getElementById('reset').click()")
  for (const id of ['plot', 'torch']) {
    await select('example', id)
    await wait("document.querySelector('#checks').dataset.state==='ready'")
  }
  // Each example retains its own edits. Leave the training draft intact.
  await select('example', 'error')
  await edit('import torch\ntorch.ten')
  await wait("document.querySelector('.cm-tooltip-autocomplete')?.textContent.includes('tensor')")
  await edit('import networkx\nprint(networkx.__version__)')
  await apply('Install networkx==3.6.1')
  await wait("document.querySelector('#output').textContent.includes('Installed networkx==3.6.1')", 130000)
  await wait(`document.querySelector('#checks').dataset.state!=='checking'&&!${action('Install')}`)
  await run(/3\.6\.1/)
  console.log('Verified preview types and an explicit install from a diagnostic')
  await select('example', 'packages')
  await wait("document.querySelector('#checks').dataset.state==='issues'")
  await view.click('#checks')
  await wait("document.querySelector('.cm-panel-lint')?.textContent.includes('humanize')")
  assert.equal(await view.evaluate(`Boolean(${action('Install')})`), false)
  await run(/2\.5 million/)
  await wait("document.querySelector('#checks').dataset.state==='ready'")
  await evaluate("document.getElementById('requirement').value='emoji==2.14.1'")
  await run(/Installed emoji==2.14.1/, 'install')
  await edit("import emoji\nprint(emoji.emojize(':thumbs_up:'))")
  await run(/👍/)
  console.log('Verified PEP 723, editor package resolution and manual installation')
  await select('example', 'plot')
  await run(/^[\s]*$/)
  await wait("document.querySelector('#output img')?.naturalWidth > 0")
  await select('example', 'torch')
  await run(/Learned weight: 2\.99[0-9]|Learned weight: 3\.000/)
  await wait("document.querySelector('#checks').dataset.state==='ready'")
  console.log('Verified Matplotlib and Torch training')
  await edit('while True: pass')
  await view.click('#run')
  await wait("document.querySelector('#status').textContent.includes('Running Python')")
  await view.click('#run')
  await wait("document.querySelector('#status').textContent.includes('Stopped')")
  await edit('import sys, numpy\nassert "torch" not in sys.modules\nprint(sys.version_info[:2], numpy.__version__)')
  await run(/\(3, 14\) 2\.4\.3/)
  await edit('# /// script\n# requires-python = ">=3.16"\n# ///\nprint(1234567)')
  await view.click('#run')
  await wait("document.querySelector('#status').dataset.state==='error'")
  assert.match(await view.evaluate<string>("document.getElementById('output').innerText"), /requires Python >=3\.16/)
  await edit('print(sys.version_info.minor)')
  await run(/^14\s*$/)
  console.log('Verified termination, Python 3.14, NumPy and error recovery')

  await view.navigate(server.url.href + '?run=unknown')
  await wait("document.querySelector('.cm-content')?.textContent.includes('celsius')")
  assert.equal(await view.evaluate("document.querySelector('#status').textContent"), 'Idle')

  await view.navigate(server.url.href + '?run=autograd')
  await wait("document.querySelector('#example')?.value==='autograd'")
  const step = "Number(document.querySelector('.training-controls input')?.value)"
  const play = '.training-controls button'
  const label = "document.querySelector('.training-controls button')?.textContent"
  await wait(`${step} >= 5 && ${step} < 200`, 130000)
  assert.equal(await view.evaluate("document.querySelector('#status').dataset.state"), 'busy')
  await view.click(play)
  await wait(`${label}==='Follow live'`)
  const controlPositions = () =>
    view.evaluate(`['#run', '.training-controls span', '.training-controls button'].map(selector => {
      const rect = document.querySelector(selector).getBoundingClientRect()
      return [rect.left, rect.width]
    })`)
  const paused = await view.evaluate<number>(step)
  await selectTrainingStep(0)
  const firstStepLayout = await controlPositions()
  const readLoss = "document.querySelector('.training-controls span').textContent"
  assert.match(await view.evaluate<string>(readLoss), /Loss 2\.093e\+0/)
  const samples = "document.querySelector('.autograd .js-plotly-plot')?.data?.[0].y"
  await wait(`${samples}?.length === 1`)
  await view.click(play)
  await wait(`${step} > ${paused}`)
  await wait("document.querySelector('#status').dataset.state==='success'")
  await wait(`${samples}?.length === 201`)
  assert.equal(await view.evaluate("document.querySelectorAll('.autograd .scatterlayer .trace').length"), 1)
  const history = await view.evaluate<number[]>(samples)
  assert.ok(history[0] > 2 && history[200] < 1e-7)
  assert.equal(await view.evaluate("document.querySelectorAll('.autograd svg[role=img]').length"), 0)
  assert.equal(await view.evaluate(step), 200)
  assert.equal(await view.evaluate(label), 'Replay')
  assert.deepEqual(await controlPositions(), firstStepLayout, 'Controls moved between step 0 and replay')
  const training = await view.evaluate<string>("document.querySelector('#output').innerText")
  assert.doesNotMatch(training, /@loss|Chart failed/)
  const loss = Number(training.match(/-> (\S+)/)?.[1])
  assert.ok(loss > 0 && loss < 1e-7, training)
  assert.match(training, /w 1\.9998\s+b -0\.9999/)
  await view.click('#checks')
  await wait("document.querySelector('#checks').dataset.state==='ready'")
  await view.click(play)
  await wait(`${step} < 200 && ${step} > 0`)
  await view.click(play)
  assert.equal(await view.evaluate(label), 'Play')
  await selectTrainingStep(25)
  assert.equal(await view.evaluate(step), 25)
  await wait(`${samples}.length === 26`)
  assert.deepEqual(await view.evaluate(samples), history.slice(0, 26))
  await view.click('#run')
  await wait(`${step} >= 5`)
  await view.click('#clear')
  await wait(`${step} >= 15`)
  await view.click('#run')
  await wait("document.querySelector('#status').textContent.includes('Stopped')")
  assert.ok((await view.evaluate<number>(step)) < 200)

  await view.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  const packagesTop = () => view.evaluate("document.querySelector('#packages').getBoundingClientRect().top + scrollY")
  const withChart = await packagesTop()
  await view.click('#clear')
  assert.equal(await view.evaluate("document.querySelector('.autograd')"), null)
  assert.equal(await packagesTop(), withChart, 'Clearing the mobile chart moved the package form')
  console.log('Verified training loss, scrubbing, replay, stop and layout stability')

  async function selectTrainingStep(value: number) {
    await evaluate(`const slider=document.querySelector('.training-controls input')
      slider.value='${value}'; slider.dispatchEvent(new Event('input', {bubbles:true}))`)
  }
} finally {
  server.stop(true)
}
