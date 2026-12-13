# pywell

Use pnpm. Keep the browser SDK in packages/pywell and the private Vite demo in apps/playground. Run Python in a dedicated terminable worker, separate from editor analysis. Do not commit generated assets or caches. Keep tests deterministic in **tests**/unit and cover the assembled app in the browser. Run pnpm lint:ci, pnpm typecheck, pnpm test and pnpm build before handoff.
