import Plotly from 'plotly.js-basic-dist-min'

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
  const chart = document.createElement('div')
  chart.className = 'training-chart'
  toolbar.append(step, loss, control, slider)
  panel.append(toolbar, chart)

  const losses: number[] = []
  let firstStep = 0
  let total = 0
  let redraw = 0
  let selected = 0
  let live = true
  let following = true
  let timer: number | undefined
  let pending = ''

  function draw() {
    redraw = 0
    const axis = { gridcolor: '#ded6cb', zeroline: false }
    void Plotly.react(
      chart,
      [
        {
          x0: firstStep,
          dx: 1,
          y: losses.slice(0, selected + 1),
          mode: 'lines+markers',
          line: { color: '#206844', width: 2.5 },
          marker: { size: 3 },
          hovertemplate: 'Step %{x}<br>Loss %{y:.4e}<extra></extra>',
        },
      ],
      {
        height: 320,
        uirevision: 1,
        margin: { t: 14, b: 44, l: 64, r: 18 },
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        font: { family: 'system-ui', size: 12, color: '#342c26' },
        hovermode: 'x',
        xaxis: { ...axis, range: [0, total], title: { text: 'Training step', standoff: 8 } },
        yaxis: { ...axis, type: 'log', exponentformat: 'power', title: { text: 'Mean squared error', standoff: 8 } },
      },
      { responsive: true, displayModeBar: false },
    ).catch((error: unknown) => {
      if (panel.isConnected) print('Chart failed. ' + String(error) + '\n')
    })
  }

  function show(index: number) {
    selected = index
    const current = firstStep + index
    slider.value = String(current)
    slider.setAttribute('aria-valuetext', 'Step ' + current)
    step.textContent = 'Step ' + current + ' / ' + total
    loss.textContent = 'Loss ' + losses[index].toExponential(3)
    if (!redraw) redraw = requestAnimationFrame(draw)
  }

  function updateControl() {
    if (live) control.textContent = following ? 'Pause view' : 'Follow live'
    else if (timer !== undefined) control.textContent = 'Pause'
    else control.textContent = selected === losses.length - 1 ? 'Replay' : 'Play'
  }

  function pause() {
    following = false
    window.clearInterval(timer)
    timer = undefined
    updateControl()
  }

  slider.oninput = () => {
    show(Math.min(slider.valueAsNumber - firstStep, losses.length - 1))
    pause()
  }
  control.onclick = () => {
    if (live) {
      following = !following
      if (following) show(losses.length - 1)
    } else if (timer !== undefined) {
      pause()
    } else {
      if (selected === losses.length - 1) show(0)
      timer = window.setInterval(() => {
        show(selected + 1)
        if (selected === losses.length - 1) pause()
      }, 20)
    }
    updateControl()
  }

  function line(text: string) {
    if (!text.startsWith('@loss ')) return print(text)
    const fields = text.trim().split(/\s+/)
    const [current, steps, value] = fields.slice(1).map(Number)
    if (
      fields.length !== 4 ||
      !Number.isSafeInteger(current) ||
      !Number.isSafeInteger(steps) ||
      current < 0 ||
      current > steps ||
      !Number.isFinite(value) ||
      value < 0
    )
      return print(text)
    if (!losses.length) {
      firstStep = current
      total = steps
      // Leave room for the widest step so that the loss stays in place.
      step.style.minWidth = 6 + 2 * String(total).length + 'ch'
      slider.min = String(firstStep)
      slider.max = String(total)
      output.append(panel)
    }
    if (current !== firstStep + losses.length || steps !== total) return print(text)
    losses.push(value)
    if (following) show(losses.length - 1)
    updateControl()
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
      control.disabled = losses.length < 2
      updateControl()
    },
    clear() {
      pause()
      cancelAnimationFrame(redraw)
      redraw = 0
      losses.length = 0
      following = true
      if (panel.isConnected) Plotly.purge(chart)
    },
  }
}
