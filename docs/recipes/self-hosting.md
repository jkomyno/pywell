# Self-hosted runtime

By default, Pywell downloads Pyodide from jsDelivr and Torch from its pinned host. A mirror lets you serve the same files yourself.

## Create a mirror

Run the mirror script from a [repository checkout](../../CONTRIBUTING.md#set-up).

```sh
pnpm mirror dist/mirror numpy matplotlib torch --cache ~/Downloads/wheels
```

This creates `dist/mirror/pyodide-314.0.2-<hash>/` with the installed Pyodide runtime, the named packages, their dependencies and a `pyodide-lock.json` that lists nothing else. `manifest.json` records the SHA-256 of each runtime file and wheel. The same contents always give the same directory name. The defaults of the SDK and playground stay as they are.

Package files come from the optional `--cache` directory when a filename matches, and otherwise from the pinned hosts. An earlier mirror works as a cache. Each file must match its SHA-256 in the package index, or the command stops without creating the directory. If the directory already exists, the command only checks it, and fails if any file is missing, changed or unknown. Relative paths start at the repository root. Keep the output in an ignored directory such as `dist/`.

## Use the mirror

Publish the hashed directory unchanged. Use its URL in every session.

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({ indexURL: '/python/pyodide-314.0.2-<hash>/' })
```

`indexURL` and `torchURL` take absolute or root-relative URLs. Set `torchURL` when you mirror the pinned Torch wheel separately. Pass the same values to [`serveOffline`](./offline.md).

For the playground, set `VITE_PYWELL_INDEX_URL` to the mirror URL when running `pnpm dev` or `pnpm build`. The app and its service worker will use that mirror.

## Serve the files

Send `.mjs` as `text/javascript` and `.wasm` as `application/wasm`. The name changes with the contents, so `Cache-Control: public, max-age=31536000, immutable` is safe. A different origin must allow CORS. Check that your host serves filenames that contain `+`, such as the Torch wheel.

## Know the scope

Other index packages are unavailable from the mirror. Name `micropip` and `packaging` to support `install` and inline dependencies, which still contact PyPI for packages outside the mirror. If you leave out `torch`, importing it uses the default Torch host. `torchURL` has no effect when the mirror includes Torch. The mirror does not include the SDK, ty or your app.

The worker rejects indexes for other Python minor versions or WebAssembly ABIs. See the [pinned versions](../../COMPATIBILITY.md#pinned-versions).

## Review the licenses

Publishing a mirror redistributes third-party binaries. Review the [Pyodide source and MPL-2.0 license](https://github.com/pyodide/pyodide/tree/314.0.2) before publishing. Python and each package have their own licenses, usually in the wheel's `.dist-info` directory. Wheels can also bundle native libraries under other terms. The Torch wheel is an unofficial build. Review these terms and add any required notices, because the script does not collect them.
