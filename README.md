# pywell

Run Python in the browser, inspect inferred types, and install packages without a server-side interpreter. The [SDK](packages/pywell/README.md) runs CPython and ty in separate Web Workers. The private playground uses CodeMirror 6.

## Run the playground

Install the tools pinned in `.mise.toml`, then start the workspace.

```sh
mise install
pnpm install --frozen-lockfile
pnpm dev
```

In development, Vite serves Python from the installed Pyodide package. It also serves pinned wheels it finds in `.cache/wheels/` at startup. Pyodide checks each wheel's digest. The rest load from their original hosts. To warm this cache from a [mirror](#host-the-runtime-yourself), copy its `.whl` files into `.cache/wheels/` and restart Vite.

Open the local URL that Vite prints. The type checker starts when you first hover over, focus or check the editor, or switch examples. Hover over `temperatures` to see its inferred type. Select **Type error** and open the diagnostic to see its quick fixes. Completions appear as you type and can add imports. Typing a call shows its signature, which Ctrl/⌘ Shift Space also opens. F12 jumps to a definition in `main.py` or previews one from a library. Select **Inline dependencies** and run the example to install a pinned wheel and recheck its imports. NumPy, Matplotlib and Torch have [preview types](packages/pywell/README.md#preview-types-before-installation) before you run anything. Diagnostics for other well-known missing packages offer to install the pinned version. Reset the session to clear packages and Python globals.

### Visual autograd

Open [the live training example](http://localhost:5173/?run=autograd) with the dev server running on port 5173. [One PyTorch neuron](apps/playground/src/autograd.py) learns a curve from nine points. Read the top graph from left to right for the forward pass and from right to left for the gradients of the squared error at `x = 1`. The bottom charts show the fit and the training loss. Edit the learning rate and press **Run** to compare.

Every five steps the example prints an `@autograd` JSON line with the current values and gradients. Drag the slider or press **Pause view** to inspect a checkpoint while training continues. **Follow live** jumps to the latest step. After training finishes or you press **Stop**, replay the available checkpoints without running Python again. Remove the short `time.sleep` to train at full speed.

The playground draws the graph and loads Plotly.js Basic for the curves. Python needs only Torch. The `run` query parameter accepts only a bundled example ID. An unknown ID leaves the default editor idle.

## Browser runtime

Pywell runs CPython 3.14.2 through [Pyodide 314.0.2](https://cdn.jsdelivr.net/pyodide/v314.0.2/full/pyodide-lock.json). NumPy 2.4.3, Matplotlib 3.10.8 and an experimental [PyTorch 2.13.0 CPU wheel](https://github.com/mmtftr/pyodide-pytorch/releases/tag/torch-2.13.0-pyodide-314.0.2-r7) download on demand. The worker registers the wheel and its SHA-256 in the package index. No Linux kernel or CPU emulator is involved.

The production playground registers a service worker that stores these files as you use them. After a run, the same build can reload and run the same imports offline. `pnpm dev` does not register it. Serve `apps/playground/dist` at the root of its origin over HTTPS or localhost, and send `sw.js` with `Cache-Control: no-cache`. The SDK guide covers the [scope and limits](packages/pywell/README.md#rerun-offline).

## Host the runtime yourself

```sh
pnpm mirror dist/mirror numpy matplotlib torch --cache ~/Downloads/wheels
```

This creates `dist/mirror/pyodide-314.0.2-<hash>/` with the installed Pyodide runtime, the named packages, their dependencies and a `pyodide-lock.json` that lists nothing else. `manifest.json` records the SHA-256 of each runtime file and wheel. The same contents always give the same directory name. The defaults of the SDK and playground stay as they are.

Package files come from the optional `--cache` directory when a filename matches, and otherwise from the pinned hosts. An earlier mirror works as a cache. Each file must match its SHA-256 in the package index, or the command stops without creating the directory. If the directory already exists, the command only checks it, and fails if any file is missing, changed or unknown. Relative paths start at the repository root. Keep the output in an ignored directory such as `dist/`.

Publish the hashed directory unchanged. Use its URL in every session.

```ts
const python = createPythonSession({ indexURL: '/python/pyodide-314.0.2-<hash>/' })
```

For the playground, set `VITE_PYWELL_INDEX_URL` to the same URL when running `pnpm dev` or `pnpm build`. The app and its service worker will use that mirror.

**Serving.** Send `.mjs` as `text/javascript` and `.wasm` as `application/wasm`. The name changes with the contents, so `Cache-Control: public, max-age=31536000, immutable` is safe. A different origin must allow CORS. Check that your host serves filenames that contain `+`, such as the Torch wheel. Pass the same `indexURL` to [`serveOffline`](packages/pywell/README.md#rerun-offline).

**Scope.** Other index packages are unavailable from the mirror. Name `micropip` and `packaging` to support `install` and inline dependencies, which still contact PyPI for packages outside the mirror. If you leave out `torch`, importing it uses the default Torch host. `torchURL` has no effect when the mirror includes Torch. The mirror does not include the SDK, ty or your app.

**Licenses.** Publishing a mirror redistributes third-party binaries. Review the [Pyodide source and MPL-2.0 license](https://github.com/pyodide/pyodide/tree/314.0.2) before publishing. Python and each package have their own licenses, usually in the wheel's `.dist-info` directory. Wheels can also bundle native libraries under other terms. The Torch wheel is an unofficial build. Review these terms and add any required notices, because the script does not collect them.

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
