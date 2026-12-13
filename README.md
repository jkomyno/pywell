# pywell

[![CI](https://github.com/jkomyno/pywell/actions/workflows/ci.yaml/badge.svg)](https://github.com/jkomyno/pywell/actions/workflows/ci.yaml)
[![npm version](https://img.shields.io/npm/v/pywell?color=blue)](https://www.npmjs.com/package/pywell)
[![npm downloads](https://img.shields.io/npm/dm/pywell?color=blue)](https://npm.chart.dev/pywell)
[![install size](https://badgen.net/packagephobia/install/pywell?color=blue)](https://packagephobia.com/result?p=pywell)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Run Python 3.14 in the browser with type inference, on-demand packages and hard timeouts.

![Pywell playground training a PyTorch neuron](./docs/media/playground.png)

`pywell` is an ESM-only browser library for running Python snippets in an editor, a docs page or an interactive notebook. The [playground](./docs/recipes/playground.md) shows how to build a CodeMirror editor and plot training loss as a PyTorch model learns.

- **Persistent sessions** keep Python variables and imports between runs. Stream output, clear globals or terminate a run.
- **On-demand packages** load NumPy, Matplotlib and an experimental CPU build of PyTorch. Install additional packages from Python requirements or inline script metadata.
- **Editor assistance** uses [ty](https://github.com/astral-sh/ty) for inferred types, diagnostics, completions and quick fixes.
- **Offline reruns** reuse the app and Python files the browser has already stored.

```sh
pnpm add pywell
```

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({
  onOutput: ({ text }) => console.log(text),
})

try {
  await python.run('import numpy as np\nx = np.arange(5)')
  await python.run('print(x.sum())') // 10
} finally {
  python.close()
}
```

See the [package README](./packages/pywell#readme) for bundler setup and the full API, or [run the playground locally](./CONTRIBUTING.md#set-up).

## How it works

The first operation starts CPython 3.14.2 in a dedicated worker through [Pyodide 314.0.2](https://cdn.jsdelivr.net/pyodide/v314.0.2/full/pyodide-lock.json). Pywell checks that the package index targets Python 3.14 on `wasm32` with ABI `2026_0`. Type checking runs independently in a second worker, so inspecting a type can start before Python downloads.

A timeout terminates the interpreter and rejects its queued jobs. Python can access JavaScript and the worker's browser APIs, including network requests. Read the [trust boundary](./COMPATIBILITY.md#trust-boundary) before accepting code from other people.

## Repository

| Path                                       | Contents                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| [`packages/pywell`](./packages/pywell)     | The SDK and complete API guide                                           |
| [`apps/playground`](./apps/playground)     | Python editor, output panel and interactive training example             |
| [`docs/recipes`](./docs/recipes)           | Sessions, dependencies, editor integration, offline use and self-hosting |
| [`COMPATIBILITY.md`](./COMPATIBILITY.md)   | Python, browser and package support                                      |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md)     | Local setup, checks and benchmarks                                       |
| [`SECURITY.md`](./SECURITY.md)             | How to report a vulnerability                                            |
| [`docs/RELEASING.md`](./docs/RELEASING.md) | Maintainer release procedure                                             |

Only `packages/pywell` goes to npm. The workspace root and playground stay private.

## License

[MIT](./LICENSE) © [Alberto Schiabel](https://github.com/jkomyno)
