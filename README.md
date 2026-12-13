# pywell

Run Python in the browser, inspect inferred types, and install packages without a server-side interpreter. The [SDK](packages/pywell/README.md) runs CPython and ty in separate Web Workers. The private playground uses CodeMirror 6.

## Run the playground

Install the tools pinned in `.mise.toml`, then start the workspace.

```sh
mise install
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL that Vite prints. The type checker starts when you first hover over, focus or check the editor, or switch examples. Hover over `temperatures` to see its inferred type. Select **Type error** and open the diagnostic to see its quick fixes. Completions appear as you type and can add imports. Typing a call shows its signature, which Ctrl/⌘ Shift Space also opens. F12 jumps to a definition in `main.py` or previews one from a library. Select **Inline dependencies** and run the example to install a pinned wheel and recheck its imports. NumPy, Matplotlib and Torch have [preview types](packages/pywell/README.md#preview-types-before-installation) before you run anything. Diagnostics for other well-known missing packages offer to install the pinned version. Reset the session to clear packages and Python globals.

## Browser runtime

Pywell runs CPython 3.14.2 through [Pyodide 314.0.2](https://cdn.jsdelivr.net/pyodide/v314.0.2/full/pyodide-lock.json). NumPy 2.4.3, Matplotlib 3.10.8 and an experimental [PyTorch 2.13.0 CPU wheel](https://github.com/mmtftr/pyodide-pytorch/releases/tag/torch-2.13.0-pyodide-314.0.2-r7) download on demand. The worker registers the wheel and its SHA-256 in the package index. No Linux kernel or CPU emulator is involved.

The production playground registers a service worker that stores these files as you use them. After a run, the same build can reload and run the same imports offline. `pnpm dev` does not register it. Serve `apps/playground/dist` at the root of its origin over HTTPS or localhost, and send `sw.js` with `Cache-Control: no-cache`. The SDK guide covers the [scope and limits](packages/pywell/README.md#rerun-offline).

## Verify a change

| Command             | What it covers                                                                   |
| ------------------- | -------------------------------------------------------------------------------- |
| `pnpm lint:ci`      | Formatting and JavaScript lint                                                   |
| `pnpm typecheck`    | SDK declarations, playground, scripts and tests                                  |
| `pnpm test`         | Offline unit tests, including ty Wasm and Python metadata parsing                |
| `pnpm build`        | SDK and production playground                                                    |
| `pnpm test:browser` | Real Chrome, types, packages, plots, training, restart, locks and offline reruns |
| `pnpm test:pack`    | Tarball install, TypeScript and a fresh Vite consumer in Chrome                  |

The last two commands need Chrome or Chromium and network access. The workspaces share esmwell's tool versions and formatting conventions. This repository has its own history.

## Measure runtime downloads

Run `pnpm measure:runtime` to load the interpreter, NumPy, Torch and Matplotlib in order in Chrome. The probe checks that heavier packages stay unloaded until requested. To exercise the optimizer, pass the path to the original `reconstruct.py` as the first argument. The probe verifies both optimizers, 120 updates each, and their final losses.

The totals cover the execution worker's resource response bodies. They exclude the editor, ty, page assets and HTTP headers. Chrome hides the Torch wheel's encoded size, so the probe uses its HTTP Content-Length and reports that substitution. These measurements describe payload sizes. A warm cache changes the bytes transferred over the network.

## Compare startup times

```sh
pnpm measure:startup path/to/reconstruct.py
```

The benchmark compares the lazy default with `preload: ['torch']` for AdamW and SGD. Each combination gets a new Chrome profile and three samples:

- **cold**: empty browser cache and a new worker
- **warm**: the same interpreter after `clearGlobals()`, with Torch still imported
- **cached**: a new worker in the same profile, after a session reset

Each line reports `prepare()`, the optimizer run and their sum. Warm lines also report `clearGlobals()` and include it in the sum. Other lines show the duration of the Torch request, which helps tell whether Chrome reused its cached wheel. Every run must complete 120 steps with a final loss below 0.01. The benchmark downloads the runtime and Torch four times. Results are single samples and depend on the network and machine.
