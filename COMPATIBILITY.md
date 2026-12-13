# Compatibility

Pywell pins its Python distribution and checks the package index at startup. This page lists the pinned versions and the limits that apply to every session.

## Pinned versions

| Component     | Version                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| CPython       | 3.14.2                                                                                                                        |
| Pyodide       | [314.0.2](https://cdn.jsdelivr.net/pyodide/v314.0.2/full/pyodide-lock.json)                                                   |
| Platform      | `wasm32` with ABI `2026_0`                                                                                                    |
| NumPy         | 2.4.3                                                                                                                         |
| Matplotlib    | 3.10.8                                                                                                                        |
| PyTorch (CPU) | [2.13.0, experimental and unofficial](https://github.com/mmtftr/pyodide-pytorch/releases/tag/torch-2.13.0-pyodide-314.0.2-r7) |
| ty bindings   | [`ty_wasm@0.0.0`, unofficial](https://github.com/astral-sh/ruff/tree/258ca11050a1b4dca1cc2ed8698261333404b866/crates/ty_wasm) |

The worker registers the Torch wheel and its SHA-256 in the Pyodide package index. It rejects any index for another Python minor version, architecture or ABI, including one from your own `indexURL`. The interpreter and packages download on demand. No Linux kernel or CPU emulator is involved.

## Browsers and bundlers

| Area         | Support                                                                    |
| ------------ | -------------------------------------------------------------------------- |
| Browsers     | Automated checks run in Chrome. Other browsers have no automated coverage  |
| Bundlers     | Any bundler that emits module workers. The packed SDK is checked with Vite |
| Modules      | ESM only                                                                   |
| Offline mode | Needs a service worker, so serve the page over HTTPS or from localhost     |

## Python packages

| Source                                                | Support                                               |
| ----------------------------------------------------- | ----------------------------------------------------- |
| Packages in the Pyodide index                         | Loaded automatically for imports                      |
| Pure Python wheels from PyPI                          | Installed on request                                  |
| Native wheels for the interpreter's WebAssembly ABI   | Installed on request                                  |
| Linux wheels                                          | Unsupported                                           |
| Native builds from source                             | Unsupported                                           |
| `pyproject.toml`                                      | Static `[project].dependencies` and `requires-python` |
| Dynamic project dependencies                          | Rejected                                              |
| Optional dependencies, dependency groups, tool tables | Ignored                                               |
| uv lockfiles                                          | Unsupported                                           |

Reset the session before changing an already loaded version. The [dependencies guide](./docs/recipes/dependencies.md) shows each way to declare packages.

## Limits

| Limit              | Value                                                                   |
| ------------------ | ----------------------------------------------------------------------- |
| Operation deadline | 120 seconds by default, including downloads. Change it with `timeoutMs` |
| Output             | 4 MiB or 8192 writes per operation, whichever comes first               |
| Type acquisition   | 256 files and 3 MB per update                                           |

## Type information

The checker reads installed stubs and typed sources. Large libraries can have incomplete types. Unresolved imports appear as information. The optional [preview stubs](./docs/recipes/editor.md#preview-types-before-installation) cover commonly used parts of NumPy, Matplotlib and Torch at the versions above.

## Environment locks

A lock covers the listed index packages and their dependencies. It leaves out the Pyodide runtime files, packages added through `install`, `installProject` or inline metadata, and other index packages loaded for an import. The [sessions guide](./docs/recipes/sessions.md#reproduce-an-environment) explains how locks are verified.

## Trust boundary

Run trusted code and packages. A worker keeps the page responsive and allows hard termination. Python can call JavaScript and use browser APIs available to the worker, including network requests and the caches of your origin, which outlast a reset. Installing a package can execute third-party code. Isolate untrusted submissions on a separate origin without sensitive resources.
