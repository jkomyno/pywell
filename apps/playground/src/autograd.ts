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
  ['loss', 455, 131],
] as const

// Only validated numbers from Python enter the drawing. The labels and geometry are fixed.
function graph(nodes: unknown) {
  if (!Array.isArray(nodes) || nodes.length !== positions.length) throw new Error('Expected seven autograd nodes.')
  const boxes = positions.map(([label, x, y], i) => {
    const [value, grad] = numbers(nodes[i], 2)
    return `<g transform="translate(${x} ${y})" text-anchor="middle">
      <rect x="-41" y="-31" width="82" height="62" rx="5" fill="#fffaf4" stroke="#cbbdad"/>
      <text y="-13" font-weight="bold">${label}</text>
      <text y="4">${value.toFixed(3)}</text>
      <text y="21" fill="#ab4400">grad ${grad.toFixed(3)}</text>
    </g>`
  })
  return `<svg viewBox="0 0 502 214" role="img" aria-label="Values and loss gradients before training at x = 1" font-size="12" fill="#342c26">
    <defs><marker id="tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#706256"/></marker></defs>
    <g stroke="#706256" stroke-width="1.4" marker-end="url(#tip)">
      <path d="M88 44L112 57"/><path d="M88 132L112 119"/>
      <path d="M190 88L214 100"/><path d="M190 174L214 162"/>
      <path d="M292 131H311"/><path d="M394 131H413"/>
    </g>${boxes.join('')}</svg>`
}

export async function renderAutograd(host: HTMLElement, json: string) {
  const data: Record<string, unknown> = JSON.parse(json)
  const xs = numbers(data.xs)
  const losses = numbers(data.losses)
  const axis = { gridcolor: '#ded6cb', zeroline: false, fixedrange: true }
  const chart = document.createElement('div')
  host.className = 'autograd'
  host.innerHTML = '<strong>Backpropagation · x = 1</strong>' + graph(data.nodes)
  host.append(chart)
  await Plotly.newPlot(
    chart,
    [
      {
        x: xs,
        y: numbers(data.targets, xs.length),
        mode: 'markers',
        name: 'Target',
        marker: { color: '#342c26', size: 8 },
      },
      {
        x: xs,
        y: numbers(data.before, xs.length),
        mode: 'lines',
        name: 'Before',
        line: { color: '#776b62', dash: 'dash' },
      },
      { x: xs, y: numbers(data.after, xs.length), mode: 'lines', name: 'After', line: { color: '#ab4400', width: 3 } },
      { y: losses, xaxis: 'x2', yaxis: 'y2', mode: 'lines', name: 'Loss', line: { color: '#206844' } },
    ],
    {
      height: 242,
      margin: { t: 8, b: 32, l: 29, r: 8 },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      font: { family: 'system-ui', size: 11, color: '#342c26' },
      legend: { orientation: 'h', y: 1.04, x: 0.5, xanchor: 'center', yanchor: 'bottom' },
      xaxis: { ...axis, domain: [0, 0.4], title: { text: 'Input x', standoff: 3 } },
      yaxis: { ...axis, anchor: 'x' },
      xaxis2: { ...axis, domain: [0.6, 1], title: { text: 'Training step', standoff: 3 } },
      yaxis2: { ...axis, anchor: 'x2', type: 'log', dtick: 2, exponentformat: 'power' },
    },
    { responsive: true, displayModeBar: false },
  )
  return () => Plotly.purge(chart)
}
