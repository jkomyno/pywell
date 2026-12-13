# pywell

Run Python in a persistent browser worker. A separate optional worker uses [ty](https://github.com/astral-sh/ty) for live diagnostics and type inference.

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

Use a bundler that emits module workers. With Vite, set `worker.format` to `'es'` and exclude `pywell` and `ty_wasm` from `optimizeDeps`. Hosts can also supply `createWorker` factories. Import `pywell/worker` and `pywell/analysis-worker` inside the corresponding dedicated entry files.

The first operation starts Python. Calls run in submission order. `run` supports top-level await and resolves after the script and figure callbacks complete. Use `print` for text. The worker sends PNGs on `plt.show()` and renders any remaining figures on success. A Python exception rejects that operation. Changes already made to globals and installed packages can persist.

`reset()` terminates the interpreter and rejects pending calls. The next operation starts clean. A timeout or worker crash also discards the queue. `close()` permanently ends the session. The default `timeoutMs` is 120000 per dispatched operation, including downloads. Output is limited to 4 MiB or 8192 writes per operation, whichever comes first.

## Start early

```ts
const python = createPythonSession({ preload: ['torch'] })
await python.prepare()
await python.run('import torch\nprint(torch.ones(2).sum())')
```

`prepare()` starts the interpreter without running your code. It follows the same queue, timeout and reset rules as `run`.

`preload` is off by default. It takes package names from the pinned index and downloads them with their dependencies while Python starts. Every new interpreter loads them, including after a reset or timeout, so list only packages that most runs need. Creating a session downloads nothing until the first operation. The first import of a preloaded package still takes time.

Mirrors and SHA-256 checks apply as usual. Unknown names, wheel URLs and failed downloads reject the operation that started Python. The next operation tries again. Use `install` for other packages.

## Reuse a warm interpreter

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

Pass a stored lock to `createEnvironment({ lock })` to replay it. Every new interpreter compares all records with the index and checks the SHA-256 of each download before it runs your code. Any difference rejects the operation.

The lock covers only the listed index packages. It does not record the Pyodide runtime files, packages added through `install`, `installProject` or inline metadata, or other index packages loaded for an import.

## Load dependencies

Pywell discovers imports from the selected Pyodide package index. Declare additional dependencies explicitly with `install` or [inline script metadata](https://packaging.python.org/en/latest/specifications/inline-script-metadata/).

```python
# /// script
# requires-python = ">=3.14"
# dependencies = ["humanize==4.12.3"]
# ///

import humanize
print(humanize.naturalsize(1048576, binary=True))
```

For a project, pass the text of its `pyproject.toml` to `installProject`. It checks `requires-python` and installs `[project].dependencies`. It ignores optional dependencies, dependency groups and tool tables, and rejects dynamic dependencies.

[Micropip](https://micropip.pyodide.org/) resolves requirements in the active interpreter. Use pure Python wheels or native wheels built for that interpreter's WebAssembly ABI. Linux wheels, native builds from source, and uv lockfiles are unsupported. Reset before changing an already loaded version. Installing a package can execute third-party code.

Execution and type checking target Python 3.14. The interpreter, NumPy, Matplotlib and experimental CPU build of Torch 2.13 download on demand. To self-host, set `indexURL` to a mirror of Pyodide 314.0.2 and `torchURL` to a mirror of the pinned Torch wheel. Use absolute or root-relative URLs. The repository's [mirror script](../../README.md#host-the-runtime-yourself) prepares a directory with only the packages you name. The worker rejects indexes for other Python minor versions or WebAssembly ABIs.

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

Keys are URLs relative to the service worker script. Values are [integrity digests](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) of the emitted files. `shell` files download during installation, so list only what the page needs to open. `assets` are stored on first use. Include the Python and ty workers, `runtime.py` and the ty Wasm file there. The playground's [`vite.config.ts`](../../apps/playground/vite.config.ts) generates both lists and compiles the worker after each build. Pass the same `indexURL` and `torchURL` as the session, and use a new URL whenever a mirror's contents change.

Bundle the worker into one script and register it from production builds only:

```ts
navigator.serviceWorker.register('/sw.js')
```

**Serving.** Use HTTPS or localhost. Serve the script from the directory of the app it covers, with `Cache-Control: no-cache`. Serve the files exactly as built, because a changed page fails its digest and stops the installation. If the script has a Content Security Policy, its `connect-src` must allow the package hosts.

**What is stored.** Only successful GET responses for the listed files, the Pyodide 314.0.2 runtime, files named in its package index and the pinned Torch wheel. Nothing is fetched early except `shell`. Pyodide still checks the SHA-256 of every wheel, including stored ones. Source code, output and other requests are never stored.

**What works offline.** Anything that ran online after the service worker took control of the page. This usually happens moments after the first load. To be sure, wait for `navigator.serviceWorker.controller` before starting Python. Packages from PyPI, including inline dependencies and `install` requirements outside the index, still need a network. So do imports and type checks that you have not used yet.

**Updates.** The page itself comes from the network when there is one. A new service worker takes over after every tab of the old build closes, then deletes that build's files. Run Python once online after that to store the new workers. Packages are kept until a build changes `indexURL`, `torchURL` or the pinned distribution. Caches are separate for each service worker scope. Browsers can evict them under storage pressure, and clearing site data removes them.

## Check types in an editor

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

| Method       | Result                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------ |
| `check`      | Diagnostics, each with `actions` that can fix or ignore it                                 |
| `hover`      | Inferred type                                                                              |
| `complete`   | Suggestions, best match first, with documentation and `edits` for any import they need     |
| `signature`  | Signatures of the surrounding call and the active parameter                                |
| `definition` | File, name range and a preview of the declaration. Bundled stubs have a `vendored://` path |

Offsets and ranges use UTF-16 code units. Edits apply to the exact source passed to the call, so discard a reply if the document has changed since. Use `files` or `setFiles` for a map of import-relative paths to Python source or stubs, such as `demo/__init__.pyi`. Each `setFiles` replaces the previous map. Merge incremental `onFiles` events from the Python session and clear the map when the interpreter resets.

Type acquisition reads installed stubs and typed sources. Each update is limited to 256 files and 3 MB. Large libraries can have incomplete types. Unresolved imports appear as information. The checker uses the unofficial `ty_wasm@0.0.0` build of [Astral's bindings](https://github.com/astral-sh/ruff/tree/258ca11050a1b4dca1cc2ed8698261333404b866/crates/ty_wasm).

### Preview types before installation

`createAnalyzer({ previewStubs: true })` loads partial stubs for NumPy 2.4.3, Matplotlib 3.10.8 and Torch 2.13.0. Hover, completions and checks then work for these packages before Python starts. The stubs are part of the SDK, so this downloads no wheels. They cover commonly used functions and classes, including `pyplot`, tensors, autograd, `torch.nn` and `torch.optim`. Other names in these packages have type `Any`. Importing a submodule that the stubs leave out still gives an information diagnostic.

When `setFiles` receives an installed package's root module, such as `torch/__init__.py`, its files replace the whole preview of that package. Clearing the files restores the preview.

### Offer to install a missing package

A diagnostic for an unresolved import can carry a `requirement`, such as `scikit-learn==1.8.0` for `sklearn`. Pass it to `python.install([requirement])` when the user asks for it. The analyzer never installs anything. It uses a fixed list of exact import names and versions from the default package index, so a misspelled or unknown module has no `requirement`.

## Trust boundary

Run trusted code and packages. A worker keeps the page responsive and allows hard termination. Python can call JavaScript and use browser APIs available to the worker, including network requests and the caches of your origin, which outlast a reset. Isolate untrusted submissions on a separate origin without sensitive resources.
