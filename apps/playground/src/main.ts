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
const python = element<HTMLSelectElement>('python')
const requirement = element<HTMLInputElement>('requirement')
const install = element<HTMLButtonElement>('install')
const hint = element('package-hint')
const defaultHint = hint.textContent
const files = new Map<string, string>()
const drafts = new Map(examples.map(({ id, source }) => [id, source]))
let selected = examples[0].id
let active: Promise<void> | undefined

if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  element('run-key').textContent = '⌘ ↵'
  element('inspect-key').textContent = '⌘ ⇧ H'
}

for (const { id, label } of examples) example.add(new Option(label, id))

const editor = createEditor({
  parent: element('editor'),
  checks: element<HTMLButtonElement>('checks'),
  position: element('position'),
  source: examples[0].source,
  onRun: () => void execute(),
})

function report(message: string, state: 'idle' | 'busy' | 'success' | 'error' = 'idle') {
  status.textContent = status.title = message
  status.dataset.state = state
}

let scrollFrame = 0
let remaining = 0
function clearOutput() {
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

function version() {
  return python.value === '3.15' ? '3.15' : '3.14'
}

function startSession() {
  return createPythonSession({
    python: version(),
    onOutput: ({ stream, text }) => append(text, stream),
    onStatus: (message) => report(message, 'busy'),
    onFiles(incoming) {
      for (const [path, source] of Object.entries(incoming)) files.set(path, source)
      void editor.setFiles(Object.fromEntries(files))
    },
    onFigure(png) {
      const image = document.createElement('img')
      image.alt = 'Python plot'
      image.src = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' }))
      image.addEventListener('load', () => image.scrollIntoView({ block: 'nearest' }))
      output.append(image)
    },
  })
}

let session = startSession()

function setBusy(busy: boolean) {
  install.disabled = example.disabled = python.disabled = busy
  runLabel.textContent = busy ? 'Stop' : 'Run'
  run.toggleAttribute('data-busy', busy)
  run.title = busy ? 'Stop and reset the Python session' : 'Run main.py'
  output.toggleAttribute('data-busy', busy)
}

function clearPackages() {
  files.clear()
  void editor.setFiles({})
}

function reset(message: string) {
  active = undefined
  session.reset()
  clearPackages()
  setBusy(false)
  clearOutput()
  report(message)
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
      if (requirement.value.trim() === pkg) requirement.value = ''
    } else if (!output.hasChildNodes()) {
      append('Finished without output.\n', 'stdout')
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

python.addEventListener('change', () => {
  session.close()
  session = startSession()
  files.clear()
  editor.setPython(version())
  clearOutput()
  report('Session reset')
  hint.textContent =
    python.value === '3.15'
      ? 'Preview supports NumPy and pure Python wheels. Use 3.14 for PyTorch and Matplotlib.'
      : defaultHint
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
