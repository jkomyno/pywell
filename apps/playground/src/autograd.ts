import Plotly from 'plotly.js-basic-dist-min'

function numbers(value: unknown, length?: number): number[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    !value.every(Number.isFinite) ||
    (length !== undefined && value.length !== length)
  ) {
    throw new Error('Expected a list of finite numbers from the autograd example.')
  }
  return value
}

const positions = [
  ['x', 47, 44],
  ['w', 47, 132],
  ['w · x', 149, 88],
  ['b', 149, 174],
  ['n = w·x + b', 251, 131],
  ['tanh(n)', 353, 131],
  ['loss(x)', 455, 131],
] as const

// Only validated numbers from Python enter the drawing. The labels and geometry are fixed.
function format(value: number) {
  return value && Math.abs(value) < 0.001 ? value.toExponential(1) : value.toFixed(3)
}

function graph(nodes: unknown) {
  if (!Array.isArray(nodes) || nodes.length !== positions.length) throw new Error('Expected seven autograd nodes.')
  const boxes = positions.map(([label, x, y], i) => {
    const [value, grad] = numbers(nodes[i], 2)
    return `<g transform="translate(${x} ${y})" text-anchor="middle">
      <rect x="-41" y="-31" width="82" height="62" rx="5" fill="#fffaf4" stroke="#cbbdad"/>
      <text y="-13" font-weight="bold">${label}</text>
      <text y="4">${format(value)}</text>
      <text y="21" fill="#ab4400">grad ${format(grad)}</text>
    </g>`
  })
  return `<svg viewBox="0 0 502 214" role="img" aria-label="Values and loss gradients at the selected training step" font-size="12" fill="#342c26">
    <defs><marker id="tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#706256"/></marker></defs>
    <g stroke="#706256" stroke-width="1.4" marker-end="url(#tip)">
      <path d="M88 44L112 57"/><path d="M88 132L112 119"/>
      <path d="M190 88L214 100"/><path d="M190 174L214 162"/>
      <path d="M292 131H311"/><path d="M394 131H413"/>
    </g>${boxes.join('')}</svg>`
}

function parseFrame(json: string) {
  const data: Record<string, unknown> = JSON.parse(json)
  const { step, steps } = data
  if (
    typeof step !== 'number' ||
    !Number.isSafeInteger(step) ||
    typeof steps !== 'number' ||
    !Number.isSafeInteger(steps) ||
    step < 0 ||
    step > steps
  )
    throw new Error('Invalid training step')
  const xs = numbers(data.xs)
  return {
    step,
    steps,
    xs,
    losses: numbers(data.losses, step + 1),
    diagram: graph(data.nodes),
    targets: numbers(data.targets, xs.length),
    before: numbers(data.before, xs.length),
    after: numbers(data.after, xs.length),
  }
}

type Frame = ReturnType<typeof parseFrame>

function draw(chart: HTMLElement, data: Frame) {
  const { xs, losses } = data
  const axis = { gridcolor: '#ded6cb', zeroline: false, fixedrange: true }
  return Plotly.react(
    chart,
    [
      {
        x: xs,
        y: data.targets,
        mode: 'markers',
        name: 'Target',
        marker: { color: '#342c26', size: 8 },
      },
      {
        x: xs,
        y: data.before,
        mode: 'lines',
        name: 'Before',
        line: { color: '#776b62', dash: 'dash' },
      },
      { x: xs, y: data.after, mode: 'lines', name: 'Fit', line: { color: '#ab4400', width: 3 } },
      { y: losses, xaxis: 'x2', yaxis: 'y2', mode: 'lines', name: 'Loss', line: { color: '#206844' } },
    ],
    {
      height: 216,
      uirevision: 1,
      margin: { t: 8, b: 32, l: 29, r: 8 },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      font: { family: 'system-ui', size: 11, color: '#342c26' },
      legend: { orientation: 'h', y: 1.04, x: 0.5, xanchor: 'center', yanchor: 'bottom' },
      xaxis: { ...axis, domain: [0, 0.4], title: { text: 'Input x', standoff: 3 } },
      yaxis: { ...axis, anchor: 'x' },
      xaxis2: { ...axis, domain: [0.6, 1], range: [0, data.steps], title: { text: 'Training step', standoff: 3 } },
      yaxis2: { ...axis, anchor: 'x2', type: 'log', range: [-10, 1], dtick: 2, exponentformat: 'power' },
    },
    { responsive: true, displayModeBar: false },
  )
}

export function createTraining(output: HTMLElement, print: (text: string) => void) {
  const panel = document.createElement('div')
  panel.className = 'autograd'
  const toolbar = document.createElement('div')
  toolbar.className = 'training-controls'
  const step = document.createElement('strong')
  const loss = document.createElement('span')
  const control = document.createElement('button')
  control.type = 'button'
  const slider = document.createElement('input')
  slider.type = 'range'
  slider.setAttribute('aria-label', 'Training step')
  const diagram = document.createElement('div')
  diagram.className = 'trace-graph'
  const chart = document.createElement('div')
  toolbar.append(step, loss, control, slider)
  panel.append(toolbar, diagram, chart)

  const frames: Frame[] = []
  let selected = 0
  let live = true
  let following = true
  let timer: number | undefined
  let pending = ''

  function show(index: number) {
    const frame = frames[index]
    selected = index
    slider.value = String(frame.step)
    slider.setAttribute('aria-valuetext', 'Step ' + frame.step)
    step.textContent = 'Step ' + frame.step + ' / ' + frame.steps
    loss.textContent = 'Mean loss ' + frame.losses[frame.step].toExponential(2)
    diagram.innerHTML = frame.diagram
    void draw(chart, frame).catch((error: unknown) => {
      if (panel.isConnected) print('Chart failed. ' + String(error) + '\n')
    })
  }

  function updateControl() {
    if (live) control.textContent = following ? 'Pause view' : 'Follow live'
    else if (timer !== undefined) control.textContent = 'Pause'
    else control.textContent = selected === frames.length - 1 ? 'Replay' : 'Play'
  }

  function pause() {
    following = false
    window.clearInterval(timer)
    timer = undefined
    updateControl()
  }

  slider.oninput = () => {
    const value = slider.valueAsNumber
    show(
      Math.max(
        0,
        frames.findLastIndex((frame) => frame.step <= value),
      ),
    )
    pause()
  }
  control.onclick = () => {
    if (live) {
      following = !following
      if (following) show(frames.length - 1)
    } else if (timer !== undefined) {
      pause()
    } else {
      if (selected === frames.length - 1) show(0)
      timer = window.setInterval(() => {
        show(selected + 1)
        if (selected === frames.length - 1) pause()
      }, 100)
    }
    updateControl()
  }

  function line(text: string) {
    if (!text.startsWith('@autograd ')) return print(text)
    try {
      const frame = parseFrame(text.slice(10))
      if (frames.length === 0) {
        slider.min = String(frame.step)
        output.append(panel)
      } else if (frame.step <= frames[frames.length - 1].step) throw new Error('Steps must increase')
      frames.push(frame)
      slider.max = String(frame.steps)
      if (frames.length === 2) slider.step = String(frame.step - frames[0].step)
      if (following) show(frames.length - 1)
      updateControl()
    } catch (error) {
      print('Cannot display training progress. ' + String(error) + '\n')
    }
  }

  return {
    write(text: string) {
      const lines = (pending + text).split('\n')
      pending = lines.pop() ?? ''
      for (const value of lines) line(value + '\n')
    },
    finish() {
      if (pending) line(pending)
      pending = ''
      live = false
      control.disabled = frames.length < 2
      updateControl()
    },
    clear() {
      pause()
      frames.length = 0
      following = true
      if (panel.isConnected) Plotly.purge(chart)
    },
  }
}
