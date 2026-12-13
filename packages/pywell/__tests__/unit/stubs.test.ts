import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync, PositionEncoding, Workspace } from 'ty_wasm'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { examples } from '../../../../apps/playground/src/examples.js'
import { knownModules, requirementFor } from '../../src/analysis/packages.js'
import { TyWorkspace } from '../../src/analysis/workspace.js'
import { withTorch } from '../../src/distribution.js'
import { previewStubs } from '../../src/stubs/index.js'

const require = createRequire(import.meta.url)
let engine: TyWorkspace
beforeAll(() => {
  initSync({ module: readFileSync(require.resolve('ty_wasm/ty_wasm_bg.wasm')) })
})
beforeEach(() => {
  engine = new TyWorkspace(previewStubs)
})
afterEach(() => engine.close())

/** Type of the last expression in the source. */
function type(source: string): string | null {
  const name = '_result'
  const lines = source.split('\n')
  const last = `${name} = ${lines.pop()}`
  const text = [...lines, last].join('\n')
  expect(engine.check(text), text).toEqual([])
  return engine.hover(text, text.lastIndexOf(name))
}

describe('preview stubs', () => {
  it('declare valid modules', () => {
    const workspace = new Workspace('/stubs', PositionEncoding.Utf16, { environment: { 'python-version': '3.14' } })
    const files = Object.entries(previewStubs).map(([path, source]) => workspace.openFile(`/stubs/${path}`, source))
    const problems = files.flatMap((file) =>
      workspace.checkFile(file).map((diagnostic) => {
        const range = diagnostic.toRange(workspace)
        return `${file.path()}:${range?.start.line} ${diagnostic.message()}`
      }),
    )
    workspace.free()
    expect(problems).toEqual([])
  })

  it('type the playground examples without false diagnostics', () => {
    for (const { id, source } of examples.filter(({ id }) => ['plot', 'torch', 'autograd'].includes(id))) {
      expect(engine.check(source), id).toEqual([])
    }
  })

  it.each([
    ['import torch\ntorch.tensor([1.0])', 'Tensor'],
    ['import torch\nx = torch.ones(2, requires_grad=True)\n(3 * x - 1).square().mean()', 'Tensor'],
    ['import torch\ntorch.autograd.grad(torch.ones(1), [torch.ones(1)])', 'tuple[Tensor, ...]'],
    ['import torch\ntorch.ones(2, 3).max(dim=1).indices', 'Tensor'],
    ['import torch\ntorch.ones(2).shape[0]', 'int'],
    ['import torch\ntorch.nn.Linear(2, 1)', 'Linear'],
    ['import torch\ntorch.distributed', 'Any'],
    ['import numpy as np\nnp.linspace(0, 1, 5)', 'ndarray[tuple[Any, ...], dtype[Any]]'],
    ['import numpy as np\n2 * np.arange(3) + 1', 'ndarray[tuple[Any, ...], dtype[Any]]'],
    ['import numpy as np\nnp.random.default_rng(0).normal()', 'int | float'],
    ['import numpy as np\nnp.bartlett(3)', 'Any'],
    ['import matplotlib.pyplot as plt\nplt.subplots()', 'tuple[Figure, Axes]'],
    ['import matplotlib.pyplot as plt\nplt.subplots(2, 2)', 'tuple[Figure, Any]'],
    ['import matplotlib.pyplot as plt\nplt.gca().plot([1, 2], "o-")', 'list[Line2D]'],
  ])('infer the last line of %j as %s', (source, expected) => {
    expect(type(source)).toBe(expected)
  })

  it('accept common programs', () => {
    const programs = [
      `import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, TensorDataset

class Net(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.first = nn.Linear(4, 8)
        self.rest = nn.Sequential(nn.ReLU(), nn.Linear(8, 2))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.rest(self.first(x))

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
model = Net().to(device)
optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=0.01)
scheduler = torch.optim.lr_scheduler.StepLR(optimizer, step_size=5)
loader = DataLoader(TensorDataset(torch.randn(16, 4), torch.randint(0, 2, (16,))), batch_size=4, shuffle=True)
for inputs, labels in loader:
    optimizer.zero_grad()
    loss = F.cross_entropy(model(inputs), labels)
    loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
    optimizer.step()
    scheduler.step()
with torch.no_grad():
    predicted = model(torch.zeros(1, 4, dtype=torch.float32)).argmax(dim=-1)
    values, indices = torch.max(torch.ones(2, 2), dim=0)
    print(f"{loss.item():.3f}", int(predicted), values.numpy().shape, indices.tolist())

@torch.no_grad()
def step(weight: torch.Tensor, rate: float = 0.1) -> None:
    weight -= rate * weight.grad
    weight.grad.zero_()
`,
      `import numpy as np
import numpy.typing as npt

def scale(values: npt.NDArray[np.float64], by: float) -> npt.NDArray[np.float64]:
    return values * by

grid = np.zeros((3, 4), dtype=np.float32)
grid[0, :] = np.arange(4)
grid += 1
x, y = np.meshgrid(np.linspace(0, 1, 3), np.linspace(0, 1, 3), indexing="ij")
rng = np.random.default_rng(seed=1)
noise = rng.normal(0, 1, size=(3, 4)) @ grid.T
values, counts = np.unique(noise.round(), return_counts=True)
print(scale(np.array([1.0, 2.0]), 2), np.linalg.norm(noise, axis=1), grid[grid > 1].mean(), -x ** 2)
print(f"{np.mean(noise):.2f}", float(np.sqrt(2)), np.where(y > 0.5, x, 0).max(), np.add.reduce(counts))
total: float = np.pi * np.float64(2)
`,
      `import matplotlib as mpl
import matplotlib.pyplot as plt
from matplotlib.ticker import MaxNLocator

mpl.rcParams["figure.dpi"] = 120
fig, axes = plt.subplots(1, 2, figsize=(8, 3), sharey=True)
axes[0].hist([1, 2, 2], bins=3, color="C0")
image = axes[1].imshow([[1, 2], [3, 4]], cmap="viridis")
fig.colorbar(image, ax=axes[1])
figure = plt.figure(figsize=(4, 4))
ax = figure.add_subplot(projection="3d")
ax.set(xlabel="x", ylabel="y")
ax.xaxis.set_major_locator(MaxNLocator(integer=True))
ax.spines["top"].set_visible(False)
plt.plot([1, 2], label="a")
plt.legend(loc="upper left")
plt.xlabel("Time"); plt.grid(True); plt.savefig("plot.png", dpi=100)
`,
    ]
    for (const program of programs) expect(engine.check(program)).toEqual([])
  })

  it('complete members and reject wrong calls', () => {
    const labels = (source: string) => engine.complete(source, source.length).map(({ label }) => label)
    expect(labels('import torch\ntorch.ten')).toContain('tensor')
    expect(labels('import torch\ntorch.tensor([1.0]).back')).toContain('backward')
    expect(labels('import numpy as np\nnp.lins')).toContain('linspace')
    expect(labels('import matplotlib.pyplot as plt\nfig, ax = plt.subplots()\nax.set_t')).toContain('set_title')
    expect(engine.check('import torch\ntorch.randn(2).backward(retain=True)')).toMatchObject([{ severity: 'error' }])
  })

  it('give way to an installed package and return after a reset', () => {
    const source = 'import torch\nimport numpy\nx = torch.tensor(1)\ny = numpy.ones(1)'
    const types = () => ['x', 'y'].map((name) => engine.hover(source, source.indexOf(`${name} =`)))
    const preview = ['Tensor', 'ndarray[tuple[Any, ...], dtype[Any]]']
    expect(types()).toEqual(preview)
    engine.setFiles({ 'torch/__init__.py': 'def tensor(data: int) -> int:\n    return data\n' })
    expect(types()).toEqual(['int', preview[1]])
    // Directories of the replaced preview must not survive as empty namespace packages.
    expect(engine.check('import torch.nn\ntorch.nn.Linear')).toMatchObject([{ severity: 'info' }])
    engine.setFiles({ 'torch/extra.pyi': 'x: int' })
    expect(types()).toEqual(preview)
    engine.setFiles({})
    expect(types()).toEqual(preview)
  })
})

describe('requirements for unresolved imports', () => {
  const requirement = (source: string) => engine.check(source).map((diagnostic) => diagnostic.requirement)

  it('cover only exact names of known modules', () => {
    expect(requirement('from sklearn.svm import SVC')).toEqual(['scikit-learn==1.8.0'])
    expect(requirement('import yaml as y')).toEqual(['pyyaml==6.0.3'])
    for (const module of ['humanize', 'pandsa', 'Pandas', 'pil', 'constructor']) {
      expect(requirement(`import ${module}`), module).toEqual([undefined])
    }
    expect(requirement('from . import pandas')).toEqual([undefined])
    expect(requirement('from typing import Optionl')).toEqual([undefined])
  })

  it('match the pinned package index', () => {
    const index = withTorch(JSON.parse(readFileSync(require.resolve('pyodide/pyodide-lock.json'), 'utf8')))
    for (const module of knownModules) {
      const [name, version] = requirementFor(module)?.split('==') ?? []
      expect(index.packages[name], module).toMatchObject({ version, imports: expect.arrayContaining([module]) })
    }
  })
})
