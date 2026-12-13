# Contributing

The ESM SDK lives in `packages/pywell` and the private Vite playground in `apps/playground`.

## Set up

Install the tools pinned in `.mise.toml`, then start the workspace.

```sh
mise install
pnpm install --frozen-lockfile
pnpm dev
```

In development, Vite serves Python from the installed Pyodide package. It also serves pinned wheels it finds in `.cache/wheels/` at startup. Pyodide checks each wheel's digest. The rest load from their original hosts. To warm this cache from a [mirror](./docs/recipes/self-hosting.md), copy its `.whl` files into `.cache/wheels/` and restart Vite.

## Use the SDK

After installing the workspace, pack the SDK from the repository root. The prepack script builds it from source. Install the result in your app and follow the [bundler setup](./packages/pywell/README.md#set-up).

```sh
pnpm -C packages/pywell pack --out /tmp/pywell.tgz
cd path/to/your-app
pnpm add /tmp/pywell.tgz
```

## Verify a change

| Command               | What it covers                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm lint:ci`        | Formatting and JavaScript lint                                                                |
| `pnpm typecheck`      | SDK declarations, playground, scripts and tests                                               |
| `pnpm test`           | Offline unit tests, including ty Wasm and Python metadata parsing                             |
| `pnpm build`          | SDK and production playground                                                                 |
| `pnpm test:browser`   | Real Chrome, types, packages, plots, training, restart, locks and offline reruns              |
| `pnpm test:pack`      | Tarball install, TypeScript and a fresh Vite consumer in Chrome                               |
| `pnpm release:verify` | Every check above plus package exports, as [docs/RELEASING.md](./docs/RELEASING.md) describes |

`pnpm test:browser` and `pnpm test:pack` need Chrome or Chromium and network access. Run them for runtime, browser or packaging changes.

Keep generated assets, Python wheels, mirrors and caches out of commits.

## Measure runtime downloads

```sh
pnpm measure:runtime
```

This loads the interpreter, NumPy, Torch and Matplotlib in order in Chrome. The probe checks that heavier packages stay unloaded until requested. To exercise the optimizer, pass the path to the original `reconstruct.py` as the first argument. The probe verifies both optimizers, 120 updates each, and their final losses.

The totals cover the execution worker's resource response bodies. They exclude the editor, ty, page assets and HTTP headers. Chrome hides the Torch wheel's encoded size, so the probe uses its HTTP Content-Length and reports that substitution. These measurements describe payload sizes. A warm cache changes the bytes transferred over the network.

## Compare startup times

```sh
pnpm measure:startup path/to/reconstruct.py
```

The benchmark compares the lazy default with `preload: ['torch']` for AdamW and SGD. Each combination gets a new Chrome profile and three samples.

| Sample     | What it measures                                                       |
| ---------- | ---------------------------------------------------------------------- |
| **cold**   | Empty browser cache and a new worker                                   |
| **warm**   | The same interpreter after `clearGlobals()`, with Torch still imported |
| **cached** | A new worker in the same profile, after a session reset                |

Each line reports `prepare()`, the optimizer run and their sum. Warm lines also report `clearGlobals()` and include it in the sum. Other lines show the duration of the Torch request, which helps tell whether Chrome reused its cached wheel. Every run must complete 120 steps with a final loss below 0.01.

The benchmark downloads the runtime and Torch four times. Results are single samples and depend on the network and machine.
