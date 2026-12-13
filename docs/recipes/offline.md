# Offline reruns

`pywell/service-worker` stores your build and the pinned Python files in the browser, so a page can reload and run again without a network.

## Create the service worker

Call `serveOffline` once at the top level of a service worker.

```ts
import { serveOffline } from 'pywell/service-worker'

serveOffline({
  version: 'build-42',
  shell: { './': 'sha256-…', 'assets/index-abc.js': 'sha256-…' },
  assets: { 'assets/worker-def.js': 'sha256-…' },
})
```

Keys are URLs relative to the service worker script. Values are [integrity digests](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) of the emitted files.

- `shell` files download during installation, so list only what the page needs to open.
- `assets` are stored on first use. Include the Python and ty workers, `runtime.py` and the ty Wasm file there.

The playground's [`vite.config.ts`](../../apps/playground/vite.config.ts) generates both lists and compiles the worker after each build. Pass the same `indexURL` and `torchURL` as the session, and use a new URL whenever a mirror's contents change.

## Register it

Bundle the worker into one script and register it from production builds only. With Vite, check `import.meta.env.PROD`.

```ts
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(console.warn)
}
```

## Serve the build

Use HTTPS or localhost. Serve the script from the directory of the app it covers, with `Cache-Control: no-cache`. Serve the files exactly as built, because a changed page fails its digest and stops the installation. If the script has a Content Security Policy, its `connect-src` must allow the package hosts.

## What is stored

The service worker stores only successful GET responses for the listed files, the Pyodide 314.0.2 runtime, files named in its package index and the pinned Torch wheel. Nothing is fetched early except `shell`. Pyodide still checks the SHA-256 of every wheel, including stored ones. Source code, output and other requests are never stored.

## What works offline

You can repeat anything that ran online after the service worker took control of the page. This usually happens moments after the first load. To be sure, wait for `navigator.serviceWorker.controller` before starting Python.

Packages from PyPI, including inline dependencies and `install` requirements outside the index, still need a network. So do imports and type checks that you have not used yet.

## Updates and eviction

The page itself comes from the network when there is one. A new service worker takes over after every tab of the old build closes, then deletes that build's files. Run Python once online after that to store the new workers.

Packages are kept until a build changes `indexURL`, `torchURL` or the pinned distribution. Caches are separate for each service worker scope. Browsers can evict them under storage pressure, and clearing site data removes them.
