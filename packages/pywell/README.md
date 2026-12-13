# pywell

[![CI](https://github.com/jkomyno/pywell/actions/workflows/ci.yaml/badge.svg)](https://github.com/jkomyno/pywell/actions/workflows/ci.yaml)
[![npm version](https://img.shields.io/npm/v/pywell?color=blue)](https://www.npmjs.com/package/pywell)
[![npm downloads](https://img.shields.io/npm/dm/pywell?color=blue)](https://npm.chart.dev/pywell)
[![install size](https://badgen.net/packagephobia/install/pywell?color=blue)](https://packagephobia.com/result?p=pywell)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/jkomyno/pywell/blob/main/LICENSE)

Run Python 3.14 in the browser with type inference, on-demand packages and hard timeouts.

![Pywell playground training a PyTorch neuron](https://raw.githubusercontent.com/jkomyno/pywell/main/docs/media/playground.png)

- **Run Python** in a persistent worker with streamed output and a per-operation timeout.
- **Check types** with [ty](https://github.com/astral-sh/ty) in a second worker. Diagnostics and hover work before the interpreter starts.
- **Install packages** as you need them. Load NumPy, Matplotlib or the experimental PyTorch CPU wheel on first import.
- **Reuse environments** with pinned package versions, integrity checks and optional offline caching.

## Set up

```sh
pnpm add pywell
```

Pywell is ESM-only and needs a bundler that emits module workers. With Vite, use this configuration.

```ts
// vite.config.ts
import { defineConfig } from 'vite'

export default defineConfig({
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['pywell', 'ty_wasm'] },
})
```

## Run Python

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({
  onOutput: ({ stream, text }) => console.log(stream, text),
  onStatus: (message) => console.log(message),
  onFigure: (png) => console.log(png.length, 'PNG bytes'),
})

try {
  await python.run('import numpy as np\nx = np.arange(5)')
  await python.run('print(x.sum())')
  await python.install(['humanize==4.12.3'])
  await python.run('import humanize\nprint(humanize.intword(2500000))')
} finally {
  python.close()
}
```

The first operation starts Python. Creating a session downloads nothing. Calls run in submission order and share one interpreter, so globals and packages persist.

`run` supports top-level await and resolves after the script and figure callbacks complete. Use `print` for text. The worker sends PNGs on `plt.show()` and renders any remaining figures on success. A Python exception rejects that operation. Changes already made to globals and installed packages can persist.

### `createPythonSession(options?)`

| Option         | Default             | Purpose                                                                         |
| -------------- | ------------------- | ------------------------------------------------------------------------------- |
| `timeoutMs`    | `120000`            | Deadline for each dispatched operation, including downloads                     |
| `preload`      | None                | Package index names to load whenever an interpreter starts                      |
| `indexURL`     | Pyodide 314.0.2 CDN | Absolute or root-relative URL of a runtime mirror                               |
| `torchURL`     | Pinned Torch wheel  | Absolute or root-relative URL of a mirror of that wheel                         |
| `createWorker` | Bundled worker      | Factory that returns a [fresh dedicated worker](#supply-your-own-workers)       |
| `onOutput`     | None                | Receives `{ stream, text }` for `stdout` and `stderr`                           |
| `onStatus`     | None                | Receives progress messages                                                      |
| `onFigure`     | None                | Receives each Matplotlib figure as PNG bytes                                    |
| `onFiles`      | None                | Receives stubs and typed sources of newly loaded packages, keyed by import path |

### Session methods

| Method                      | Effect                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| `prepare()`                 | Starts the interpreter and loads `preload` packages without running your code             |
| `run(source)`               | Runs a script in the persistent `__main__` namespace                                      |
| `install(requirements)`     | Installs a list of package requirements                                                   |
| `installProject(pyproject)` | Checks `requires-python` and installs `[project].dependencies` from `pyproject.toml` text |
| `clearGlobals()`            | Gives later runs an empty `__main__` namespace and keeps loaded modules                   |
| `reset()`                   | Terminates the interpreter and rejects pending calls. The next operation starts clean     |
| `close()`                   | Terminates the interpreter and permanently ends the session                               |

All methods except `reset` and `close` return promises and wait their turn in the queue. A timeout or worker crash discards the interpreter and the queue. Output is limited to 4 MiB or 8192 writes per operation, whichever comes first.

The [sessions guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/sessions.md) shows plots, cancellation, early startup and warm reuse. The [dependencies guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/dependencies.md) covers packages.

## Check types

```ts
import { createAnalyzer } from 'pywell/analysis'

const analyzer = createAnalyzer()
try {
  const code = 'values = [1, 2, 3]'
  console.log(await analyzer.hover(code, 0)) // list[int]
  console.log(await analyzer.check('count: int = "wrong"'))
  console.log(await analyzer.complete('Path', 4)) // pathlib.Path, with its import edit
  console.log(await analyzer.signature('max(1, )', 7))
  console.log(await analyzer.definition('print', 2))
} finally {
  analyzer.close()
}
```

### `createAnalyzer(options?)`

| Option         | Default        | Purpose                                                                                   |
| -------------- | -------------- | ----------------------------------------------------------------------------------------- |
| `files`        | None           | Python sources and stubs keyed by import-relative path, such as `demo/__init__.pyi`       |
| `previewStubs` | `false`        | Loads [partial types](#preview-types-before-installation) for NumPy, Matplotlib and Torch |
| `createWorker` | Bundled worker | Factory that returns a [fresh dedicated worker](#supply-your-own-workers)                 |

### Analyzer methods

| Method                       | Result                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `check(source)`              | Diagnostics, each with `actions` that can fix or ignore it                                 |
| `hover(source, offset)`      | Inferred type, or `null` outside a symbol                                                  |
| `complete(source, offset)`   | Suggestions, best match first, with documentation and `edits` for any import they need     |
| `signature(source, offset)`  | Signatures of the surrounding call and the active parameter, or `null` outside a call      |
| `definition(source, offset)` | File, name range and a preview of the declaration. Bundled stubs have a `vendored://` path |
| `setFiles(files)`            | Replaces all supplementary sources and stubs. An empty object clears them                  |
| `close()`                    | Stops the worker and rejects pending calls                                                 |

Offsets and ranges use UTF-16 code units. Edits apply to the exact source passed to the call, so discard a reply if the document has changed since. The [editor guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/editor.md) connects diagnostics, installed types and install offers.

### Preview types before installation

`createAnalyzer({ previewStubs: true })` loads partial stubs for NumPy 2.4.3, Matplotlib 3.10.8 and Torch 2.13.0. Hover, completions and checks then work for these packages before Python starts. The stubs are part of the SDK, so this downloads no wheels. The [editor guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/editor.md#preview-types-before-installation) describes their coverage.

## Reproduce an environment

```ts
import { createEnvironment } from 'pywell'

const env = createEnvironment({
  dependencies: { numpy: '2.4.3', torch: '2.13.0+pyodide314.0.2.r7' },
})
const lock = await env.lock() // JSON-safe, so you can store it
const python = await env.createSession({ onOutput: ({ text }) => console.log(text) })
```

Pins must match the versions in the package index exactly. Close each session yourself.

### `createEnvironment(options)`

| Option         | Purpose                                                              |
| -------------- | -------------------------------------------------------------------- |
| `dependencies` | Exact versions from the package index. Provide either this or `lock` |
| `lock`         | Result of an earlier `lock()` call to verify and replay              |

`timeoutMs`, `indexURL`, `torchURL`, `createWorker` and `onStatus` work as they do for a session.

### Environment methods

| Method                   | Effect                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `lock()`                 | Resolves the pins and their dependencies, or checks a replayed lock. Starts no worker                                       |
| `prepare()`              | Starts one session early and loads every locked package                                                                     |
| `createSession(events?)` | Returns the prepared session, or a new one that starts on first use. Takes `onOutput`, `onStatus`, `onFigure` and `onFiles` |
| `close()`                | Closes a prepared session that nobody claimed and stops creating sessions                                                   |

The [sessions guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/sessions.md#reproduce-an-environment) explains what a lock records and verifies.

## Rerun offline

`pywell/service-worker` stores your build and the pinned Python files in the browser, so a page can reload and run again without a network. Call it once at the top level of a service worker.

```ts
import { serveOffline } from 'pywell/service-worker'

serveOffline({
  version: 'build-42',
  shell: { './': 'sha256-…', 'assets/index-abc.js': 'sha256-…' },
  assets: { 'assets/worker-def.js': 'sha256-…' },
})
```

### `serveOffline(options)`

| Option     | Purpose                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------- |
| `version`  | Required build identifier. Each value has its own app cache                                   |
| `shell`    | Files that open the page, stored during installation. Maps relative URLs to integrity digests |
| `assets`   | Other build files in the same form, stored on first use                                       |
| `indexURL` | Same value as the Python session                                                              |
| `torchURL` | Same value as the Python session                                                              |

The [offline guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/offline.md) covers digests, registration, serving, storage and updates.

## Supply your own workers

Hosts can replace the bundled workers with `createWorker` factories. Import the matching entry point inside each dedicated worker file.

```ts
// python-worker.ts
import 'pywell/worker'
```

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({
  createWorker: () => new Worker(new URL('./python-worker.ts', import.meta.url), { type: 'module' }),
})
```

Return a new worker on every call, because a reset terminates the previous one. Use `pywell/analysis-worker` in the same way for `createAnalyzer`.

## Entry points

| Import                   | Use it for                                           |
| ------------------------ | ---------------------------------------------------- |
| `pywell`                 | `createPythonSession`, `createEnvironment` and types |
| `pywell/analysis`        | `createAnalyzer` and types                           |
| `pywell/service-worker`  | `serveOffline`                                       |
| `pywell/worker`          | A custom Python worker file                          |
| `pywell/analysis-worker` | A custom type checker worker file                    |
| `pywell/package.json`    | SDK package metadata                                 |

## Recipes

[Sessions and plots](https://github.com/jkomyno/pywell/blob/main/docs/recipes/sessions.md) · [Dependencies](https://github.com/jkomyno/pywell/blob/main/docs/recipes/dependencies.md) · [Editor integration](https://github.com/jkomyno/pywell/blob/main/docs/recipes/editor.md) · [Offline reruns](https://github.com/jkomyno/pywell/blob/main/docs/recipes/offline.md) · [Self-hosting](https://github.com/jkomyno/pywell/blob/main/docs/recipes/self-hosting.md) · [Playground](https://github.com/jkomyno/pywell/blob/main/docs/recipes/playground.md)

## Compatibility

Execution and type checking target Python 3.14. The interpreter, NumPy, Matplotlib and an experimental CPU build of Torch 2.13 download on demand. The worker rejects indexes for other Python minor versions or WebAssembly ABIs. See the [compatibility reference](https://github.com/jkomyno/pywell/blob/main/COMPATIBILITY.md) for versions and limits, and the [self-hosting guide](https://github.com/jkomyno/pywell/blob/main/docs/recipes/self-hosting.md) to serve the runtime yourself.

## Trust boundary

Run trusted code and packages. A worker keeps the page responsive and allows hard termination. Python can call JavaScript and use browser APIs available to the worker, including network requests and the caches of your origin, which outlast a reset. Isolate untrusted submissions on a separate origin without sensitive resources.

## License

[MIT](https://github.com/jkomyno/pywell/blob/main/LICENSE)
