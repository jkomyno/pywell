# pywell

Use pnpm and the versions in `.mise.toml`. Keep the ESM SDK in `packages/pywell` and the private Vite demo in `apps/playground`. Never commit generated assets, Python wheels, or caches.

Run Python in a dedicated terminable worker, separate from editor analysis. Keep worker entry URLs resolvable after declaration emit and tarball installation. Preserve per-session job ordering and reject queued work when an interpreter is lost. Target Python 3.14 in both workers and local tests. Keep README.md aligned with the pinned Pyodide distribution and its ABI checks. Never expose source to a remote execution service.

Keep unit tests deterministic in `__tests__/unit`. Run `pnpm lint:ci`, `pnpm typecheck`, `pnpm test` and `pnpm build`. For runtime, browser, or packaging changes also run `pnpm test:browser` and `pnpm test:pack`. The browser checks require Chrome and live package hosts.

Run `pnpm measure:runtime` after changing the default package index or import loading. It checks for eager downloads and reports cumulative resource sizes in Chrome.
