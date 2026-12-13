# Dependencies

Pywell discovers imports from the selected Pyodide package index and loads those packages before your code runs. Declare every other dependency explicitly.

## Install packages

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession({ onOutput: ({ text }) => console.log(text) })

try {
  await python.install(['humanize==4.12.3'])
  await python.run('import humanize\nprint(humanize.intword(2500000))')
} finally {
  python.close()
}
```

Installed packages stay until the interpreter ends. Reset before changing an already loaded version.

## Declare dependencies in a script

Scripts can carry [inline script metadata](https://packaging.python.org/en/latest/specifications/inline-script-metadata/). `run` checks `requires-python` and installs the dependencies first.

```python
# /// script
# requires-python = ">=3.14"
# dependencies = ["humanize==4.12.3"]
# ///

import humanize
print(humanize.naturalsize(1048576, binary=True))
```

## Install a project

```ts
import { createPythonSession } from 'pywell'

const python = createPythonSession()
const response = await fetch('/pyproject.toml')
if (!response.ok) throw new Error(`Cannot load pyproject.toml (HTTP ${response.status})`)
await python.installProject(await response.text())
```

`installProject` takes the text of a `pyproject.toml`. It checks `requires-python` and installs `[project].dependencies`. It ignores optional dependencies, dependency groups and tool tables, and rejects dynamic dependencies.

## Know the limits

[Micropip](https://micropip.pyodide.org/) resolves requirements in the active interpreter. Use pure Python wheels or native wheels built for that interpreter's WebAssembly ABI. Linux wheels, native builds from source and uv lockfiles are unsupported. Installing a package can execute third-party code.

For packages from the pinned index, you can also use [`preload`](./sessions.md#start-early) or a [locked environment](./sessions.md#reproduce-an-environment). [COMPATIBILITY.md](../../COMPATIBILITY.md#python-packages) summarizes the supported sources.
