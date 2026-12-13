# pywell

Use pnpm and the versions in `.mise.toml`. Keep the ESM SDK in `packages/pywell` and the private Vite demo in `apps/playground`. Never commit generated assets, Python wheels, or caches.

Run Python in a dedicated terminable worker, separate from editor analysis. Keep worker entry URLs resolvable after declaration emit and tarball installation. Preserve per-session job ordering and reject queued work when an interpreter is lost. Target Python 3.14 in both workers and local tests. Keep README.md aligned with the pinned Pyodide distribution and its ABI checks. Never expose source to a remote execution service.

Keep unit tests deterministic in `__tests__/unit`. Run `pnpm lint:ci`, `pnpm typecheck`, `pnpm test` and `pnpm build`. For runtime, browser, or packaging changes also run `pnpm test:browser` and `pnpm test:pack`. The browser checks require Chrome and live package hosts.

`pnpm test:browser` ends with the offline check. After changing only the service worker or its build step, run `pnpm build && bun scripts/offline.ts`. After changing `scripts/mirror.ts`, the Pyodide version or the Torch pin, run `pnpm mirror dist/mirror numpy torch` twice. The second run must print the same path without downloading. Then run Python in Chrome with that directory as `indexURL`. Never commit a mirror.

When changing `scripts/dev-runtime.ts`, verify `pnpm dev` with cached and uncached wheels. The dev server serves the installed interpreter and optional `.cache/wheels/` files. Production uses the pinned CDN or `VITE_PYWELL_INDEX_URL`.

Run `pnpm measure:runtime` after changing the default package index or import loading. It checks for eager downloads and reports cumulative resource sizes in Chrome.

Only `packages/pywell` is publishable. Keep the root README short, the npm API guide in `packages/pywell/README.md`, recipes in `docs/recipes/` and release instructions in `docs/RELEASING.md`. Use `pnpm release:verify` for release checks. It includes `pnpm check:exports` and a clean packed-consumer test. Keep release verification separate from the job that can publish.
