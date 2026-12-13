# Sessions

A session owns one Python interpreter in a dedicated worker. Calls run in submission order and share its globals and packages. The [package README](../../packages/pywell/README.md#run-python) lists every option and method.

## Show output and plots

```ts
import { createPythonSession } from 'pywell'

const output = document.querySelector<HTMLElement>('#output')!

const python = createPythonSession({
  onOutput: ({ text }) => output.append(text),
  onFigure(png) {
    const image = new Image()
    image.alt = 'Python plot'
    image.src = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' }))
    image.addEventListener('load', () => URL.revokeObjectURL(image.src))
    output.append(image)
  },
})

await python.run(`
import matplotlib.pyplot as plt

plt.plot([1, 4, 9, 16])
plt.show()
`)
```

Each `plt.show()` sends its figures right away. Figures that are still open render when the script succeeds.

## Stop a run

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({ timeoutMs: 30_000 })
document.querySelector('#stop')!.addEventListener('click', () => python.reset())

try {
  await python.run('while True: pass')
} catch (error) {
  if (error instanceof DOMException && error.name === 'AbortError') console.log('Stopped')
  else throw error
}
```

`reset()` terminates the interpreter, even inside a busy loop. Pending calls reject with an `AbortError`. A missed deadline also discards the queue, and its calls reject with a `TimeoutError`. The next operation starts a clean interpreter.

## Start early

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({ preload: ['torch'] })
await python.prepare()
await python.run('import torch\nprint(torch.ones(2).sum())')
```

`prepare()` starts the interpreter without running your code. It follows the same queue, timeout and reset rules as `run`.

`preload` is off by default. It takes package names from the pinned index and downloads them with their dependencies while Python starts. Every new interpreter loads them, including after a reset or timeout, so list only packages that most runs need. Creating a session downloads nothing until the first operation. The first import of a preloaded package still takes time.

Mirrors and SHA-256 checks apply as usual. Unknown names, wheel URLs and failed downloads reject the operation that started Python. The next operation tries again. Use `install` for other packages.

## Reuse a warm interpreter

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({ onOutput: ({ text }) => console.log(text) })
await python.run('import torch\nx = torch.ones(2)')
await python.clearGlobals()
await python.run('import torch\nprint("x" in globals())') // False
```

`clearGlobals()` gives later runs an empty `__main__` namespace. It waits its turn in the queue. Installed packages and loaded modules stay, so importing Torch again is immediate. Changes to module state, files, environment variables and background tasks also stay. Python can free large objects from the old namespace later, during automatic garbage collection. Use `reset()` for a clean interpreter.

## Reproduce an environment

```ts
import { createEnvironment } from 'pywell'

const env = createEnvironment({
  dependencies: { numpy: '2.4.3', torch: '2.13.0+pyodide314.0.2.r7' },
})
const lock = await env.lock() // JSON-safe, so you can store it
await env.prepare()

const first = await env.createSession({ onOutput: ({ text }) => console.log(text) })
const second = await env.createSession()
```

Pins must match the versions in the package index exactly. `lock()` records every direct and transitive package with its version and SHA-256, in a stable order.

`prepare()` starts one session and loads all locked packages. The first `createSession()` call returns it. Later sessions start on first use, each with its own worker and the same packages. Close each session yourself. `env.close()` closes a prepared session that nobody claimed.

### Replay a lock

```ts
import { createEnvironment, type EnvironmentLock } from 'pywell'

export async function replay(stored: string) {
  const lock: EnvironmentLock = JSON.parse(stored)
  const env = createEnvironment({ lock })
  return env.createSession({ onOutput: ({ text }) => console.log(text) })
}
```

Every new interpreter compares all records with the index and checks the SHA-256 of each download before it runs your code. Any difference rejects the operation.

The lock covers only the listed index packages. It does not record the Pyodide runtime files, packages added through `install`, `installProject` or inline metadata, or other index packages loaded for an import.
