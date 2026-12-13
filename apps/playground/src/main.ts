import { createPythonSession } from 'pywell'
import { createEditor } from './editor'
import { examples } from './examples'
import './style.css'

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing element #${id}`)
  return node as T
}

const run = element<HTMLButtonElement>('run')
const runLabel = element('run-label')
const output = element('output')
const status = element('status')
const example = element<HTMLSelectElement>('example')
const requirement = element<HTMLInputElement>('requirement')
const install = element<HTMLButtonElement>('install')
const files = new Map<string, string>()
const installed = new Set<string>()
const drafts = new Map(examples.map(({ id, source }) => [id, source]))
const runId = new URLSearchParams(location.search).get('run')
const linked = examples.find(({ id }) => id === runId)
const initial = linked ?? examples[0]
let selected = initial.id
let active: Promise<void> | undefined

if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  element('run-key').textContent = '⌘ ↵'
  element('inspect-key').textContent = '⌘ ⇧ H'
}

for (const { id, label } of examples) example.add(new Option(label, id))
example.value = selected

const editor = createEditor({
  parent: element('editor'),
  checks: element<HTMLButtonElement>('checks'),
  position: element('position'),
  source: initial.source,
  onRun: () => void execute(),
  canInstall: (requirement) => !installed.has(requirement),
  onInstall: (requirement) => void execute(requirement),
})

function report(message: string, state: 'idle' | 'busy' | 'success' | 'error' = 'idle') {
  status.textContent = status.title = message
  status.dataset.state = state
}

let scrollFrame = 0
let remaining = 0
let disposeChart: (() => void) | undefined
function clearOutput() {
  disposeChart?.()
  disposeChart = undefined
  remaining = 128_000
  for (const image of output.querySelectorAll('img')) URL.revokeObjectURL(image.src)
  output.replaceChildren()
}

function append(text: string, stream: 'stdout' | 'stderr') {
  if (remaining <= 0) return
  const chunk = document.createElement('span')
  chunk.className = stream
  chunk.textContent = text.slice(0, remaining)
  remaining -= text.length
  if (remaining <= 0) chunk.textContent += '\nOutput limit reached.'
  output.append(chunk)
  if (!scrollFrame) {
    scrollFrame = requestAnimationFrame(() => {
      output.scrollTop = output.scrollHeight
      scrollFrame = 0
    })
  }
}

const session = createPythonSession({
  indexURL: import.meta.env.VITE_PYWELL_INDEX_URL ?? (import.meta.env.DEV ? '/__python/' : undefined),
  onOutput: ({ stream, text }) => append(text, stream),
  onStatus: (message) => report(message, 'busy'),
  onFiles(incoming) {
    for (const [path, source] of Object.entries(incoming)) files.set(path, source)
    editor.setFiles(Object.fromEntries(files))
  },
  onFigure(png) {
    const image = document.createElement('img')
    image.alt = 'Python plot'
    image.src = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' }))
    image.addEventListener('load', () => image.scrollIntoView({ block: 'nearest' }))
    output.append(image)
  },
})

function setBusy(busy: boolean) {
  install.disabled = example.disabled = busy
  runLabel.textContent = busy ? 'Stop' : 'Run'
  run.toggleAttribute('data-busy', busy)
  run.title = busy ? 'Stop and reset the Python session' : 'Run main.py'
  output.toggleAttribute('data-busy', busy)
}

function clearPackages() {
  files.clear()
  installed.clear()
  editor.setFiles({})
}

function reset(message: string) {
  active = undefined
  session.reset()
  clearPackages()
  setBusy(false)
  clearOutput()
  report(message)
}

// Read the final line after stdout chunks have been joined, even when a write split the JSON.
async function showTraining() {
  const text = output.textContent
  const result = /(?:^|\n)@autograd ([^\n]+)\n?$/.exec(text)
  if (!result) return
  const host = document.createElement('div')
  // Trim just the final line, keeping previous messages, errors and figures.
  let trim = text.length - result.index
  for (const chunk of Array.from(output.querySelectorAll('span')).reverse()) {
    if (trim <= 0) break
    const length = chunk.textContent.length
    if (length <= trim) chunk.remove()
    else chunk.textContent = chunk.textContent.slice(0, -trim)
    trim -= length
  }
  output.append(host)
  const { renderAutograd } = await import('./autograd')
  if (!host.isConnected) return
  const dispose = await renderAutograd(host, result[1])
  if (host.isConnected) disposeChart = dispose
  else dispose()
}

async function execute(pkg?: string) {
  if (active) return
  clearOutput()
  setBusy(true)
  report(pkg ? `Installing ${pkg}…` : 'Running…', 'busy')
  const job = pkg ? session.install([pkg]) : session.run(editor.source())
  active = job
  try {
    await job
    if (active !== job) return
    if (pkg) {
      append(`Installed ${pkg}\n`, 'stdout')
      // Some packages ship no types. Check again to withdraw the offer to install them.
      installed.add(pkg)
      editor.setFiles(Object.fromEntries(files))
      if (requirement.value.trim() === pkg) requirement.value = ''
    } else if (!output.hasChildNodes()) {
      append('Finished without output.\n', 'stdout')
    }
    if (!pkg && selected === 'autograd') {
      await showTraining()
      if (active !== job) return
    }
    report(pkg ? 'Installed' : 'Completed', 'success')
  } catch (error) {
    if (active !== job) return
    if (error instanceof DOMException && error.name === 'TimeoutError') clearPackages()
    append(error instanceof Error ? error.message : String(error), 'stderr')
    report(pkg ? 'Install failed' : 'Run failed', 'error')
  } finally {
    if (active === job) {
      active = undefined
      setBusy(false)
    }
  }
}

example.addEventListener('change', () => {
  drafts.set(selected, editor.source())
  selected = example.value
  editor.setSource(drafts.get(selected) ?? '')
  clearOutput()
  report('Idle')
})

element('packages').addEventListener('submit', (event) => {
  event.preventDefault()
  const pkg = requirement.value.trim()
  if (pkg) void execute(pkg)
})

element('clear').addEventListener('click', clearOutput)
element('inspect').addEventListener('click', editor.inspect)
element('reset').addEventListener('click', () => reset('Session reset'))
run.addEventListener('click', () => (active ? reset('Stopped · Session reset') : void execute()))

window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  active = undefined
  clearOutput()
  session.close()
  editor.destroy()
})

if (linked) void execute()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Offline reruns are optional, so a blocked registration only logs a warning.
  navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(console.warn)
}
