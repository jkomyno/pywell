# Editor assistance

`pywell/analysis` runs ty in its own worker. The worker starts on the first call and needs no Python session. The [package README](../../packages/pywell/README.md#check-types) lists every method.

## Show diagnostics in CodeMirror

```ts
import { linter } from '@codemirror/lint'
import { createAnalyzer } from 'pywell/analysis'

const analyzer = createAnalyzer({ previewStubs: true })

export const pythonLinter = linter(async (view) => {
  const { doc } = view.state
  const diagnostics = await analyzer.check(doc.toString())
  return diagnostics.map(({ from, to, severity, message, actions }) => ({
    from,
    to,
    severity,
    message,
    actions: actions.map(({ title, edits }) => ({
      name: title,
      apply(target) {
        if (target.state.doc.eq(doc)) target.dispatch({ changes: edits })
      },
    })),
  }))
})
```

Offsets and ranges use UTF-16 code units, as CodeMirror does. Edits apply to the exact source passed to the call, so discard a reply if the document has changed since. The playground's [`editor.ts`](../../apps/playground/src/editor.ts) and [`assistance.ts`](../../apps/playground/src/assistance.ts) add hover types, completions, signatures and definitions.

## Use types from installed packages

A Python session reports the stubs and typed sources of each package it loads. Merge them into one map for the analyzer.

```ts
import { createPythonSession } from 'pywell'
import { createAnalyzer } from 'pywell/analysis'

const files = new Map<string, string>()
const analyzer = createAnalyzer()
const python = createPythonSession({
  onFiles(incoming) {
    for (const [path, source] of Object.entries(incoming)) files.set(path, source)
    analyzer.setFiles(Object.fromEntries(files)).catch(console.error)
  },
})

export async function reset() {
  python.reset()
  files.clear()
  await analyzer.setFiles({})
}
```

`onFiles` events are incremental, while each `setFiles` call replaces the previous map. Clear the map whenever the interpreter is lost, including after a timeout. Check the document again after `setFiles` resolves.

You can also pass your own modules through `files` or `setFiles`. Keys are import-relative paths to Python source or stubs, such as `demo/__init__.pyi`.

Type acquisition reads installed stubs and typed sources. Each update is limited to 256 files and 3 MB. Large libraries can have incomplete types. Unresolved imports appear as information. The checker uses the unofficial `ty_wasm@0.0.0` build of [Astral's bindings](https://github.com/astral-sh/ruff/tree/258ca11050a1b4dca1cc2ed8698261333404b866/crates/ty_wasm).

## Preview types before installation

`createAnalyzer({ previewStubs: true })` loads partial stubs for NumPy 2.4.3, Matplotlib 3.10.8 and Torch 2.13.0. Hover, completions and checks then work for these packages before Python starts. The stubs are part of the SDK, so this downloads no wheels.

They cover commonly used functions and classes, including `pyplot`, tensors, autograd, `torch.nn` and `torch.optim`. Other names in these packages have type `Any`. Importing a submodule that the stubs leave out still gives an information diagnostic.

When `setFiles` receives an installed package's root module, such as `torch/__init__.py`, its files replace the whole preview of that package. Clearing the files restores the preview.

## Offer to install a missing package

A diagnostic for an unresolved import can carry a `requirement`, such as `scikit-learn==1.8.0` for `sklearn`. Install it when the user asks for it.

```ts
import type { PythonSession } from 'pywell'
import type { Diagnostic } from 'pywell/analysis'

export async function installMissing(python: PythonSession, { requirement }: Diagnostic) {
  if (requirement && confirm(`Install ${requirement}?`)) await python.install([requirement])
}
```

The analyzer never installs anything. It uses a fixed list of exact import names and versions from the default package index, so a misspelled or unknown module has no `requirement`.
