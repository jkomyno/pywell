# pywell

Run Python in the browser, inspect inferred types, and install packages without a server-side interpreter. The [SDK](packages/pywell/README.md) runs CPython and ty in separate Web Workers. The private playground uses CodeMirror 6.

## Run the playground

Install the tools pinned in `.mise.toml`, then start the workspace.

```sh
mise install
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL that Vite prints. Hover over `temperatures` to see its inferred type. Select **Type error** and open the diagnostic. Select **Inline dependencies** and run the example to install a pinned wheel and recheck its imports. Reset the session to clear packages and Python globals.

## Choose a runtime

| Playground choice | CPython | NumPy | Matplotlib  | CPU PyTorch             |
| ----------------- | ------- | ----- | ----------- | ----------------------- |
| Default           | 3.14.2  | 2.4.3 | 3.10.8      | 2.13.0, experimental r7 |
| Preview           | 3.15.2  | 2.5.5 | Unavailable | Unavailable             |

The default uses [Pyodide 314.0.2](https://cdn.jsdelivr.net/pyodide/v314.0.2/full/pyodide-lock.json) with a [downstream Torch wheel](https://github.com/mmtftr/pyodide-pytorch/releases/tag/torch-2.13.0-pyodide-314.0.2-r7). The worker registers the wheel and its SHA-256 in the package index. No Linux kernel or CPU emulator is involved. The [3.15 preview index](https://cdn.jsdelivr.net/pyodide/v315.0.0a3/full/pyodide-lock.json) targets a different WebAssembly ABI. Running Torch 2.15 and Matplotlib together there requires compatible native builds, including the plotting extensions. Never load a cp314 extension into cp315.

## Verify a change

| Command             | What it covers                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm lint:ci`      | Formatting and JavaScript lint                                                              |
| `pnpm typecheck`    | SDK declarations, playground, scripts and tests                                             |
| `pnpm test`         | Offline unit tests, including ty Wasm and Python metadata parsing                           |
| `pnpm build`        | SDK and production playground                                                               |
| `pnpm test:browser` | Real Chrome, inferred types, package installation, plots, training, termination and preview |
| `pnpm test:pack`    | Tarball install, TypeScript and a fresh Vite consumer in Chrome                             |

The last two commands need Chrome or Chromium and network access. The workspaces share esmwell's tool versions and formatting conventions. This repository has its own history.

## Measure runtime downloads

Run `pnpm measure:runtime` to load the default interpreter, NumPy, Torch and Matplotlib in order in Chrome. The probe checks that heavier packages stay unloaded until requested. To exercise the optimizer, pass the path to the original `reconstruct.py` as the first argument. The probe verifies both optimizers, 120 updates each, and their final losses.

The totals cover the execution worker's resource response bodies. They exclude the editor, ty, page assets and HTTP headers. Chrome hides the Torch wheel's encoded size, so the probe uses its HTTP Content-Length and reports that substitution. These measurements describe payload sizes. A warm cache changes the bytes transferred over the network.
