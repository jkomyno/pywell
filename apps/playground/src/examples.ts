import autograd from './autograd.py?raw'

export const examples = [
  {
    id: 'types',
    label: 'Type inference',
    source: `# Hover over temperatures or average to inspect their types.
def celsius(fahrenheit: int) -> float:
    return (fahrenheit - 32) * 5 / 9


readings = [54, 57, 61, 68, 73, 72, 65, 60]
temperatures = [celsius(value) for value in readings]
average = sum(temperatures) / len(temperatures)

for hour, temp in enumerate(temperatures, start=9):
    bar = "▰" * round(temp)
    print(f"{hour:02}:00  {bar}  {temp:.1f}°C")

print(f"\\nAverage: {average:.1f}°C")
`,
  },
  {
    id: 'error',
    label: 'Type error',
    source: `def double(value: int) -> int:
    return value * 2


# Try removing the quotes around 21.
result = double("21")
print(result)
`,
  },
  {
    id: 'packages',
    label: 'Inline dependencies',
    source: `# /// script
# dependencies = ["humanize==4.12.3"]
# ///

import humanize

print(humanize.naturalsize(1_048_576, binary=True))
print(humanize.intword(2_500_000))
`,
  },
  {
    id: 'plot',
    label: 'NumPy & Matplotlib',
    source: `import numpy as np
import matplotlib.pyplot as plt

x = np.linspace(0, 4 * np.pi, 200)
wave = np.sin(x) * np.exp(-x / 6)

fig, ax = plt.subplots(figsize=(6, 3))
ax.plot(x, wave, color="#ab4400", linewidth=2)
ax.fill_between(x, wave, alpha=0.1, color="#ab4400")
ax.set_title("Damped oscillation")
fig.tight_layout()
plt.show()
`,
  },
  {
    id: 'torch',
    label: 'PyTorch training',
    source: `import torch

# Fit y = 3x using automatic differentiation.
x = torch.tensor([1., 2., 3.])
y = 3 * x
weight = torch.tensor(0., requires_grad=True)
optimizer = torch.optim.SGD([weight], lr=0.05)

for step in range(12):
    optimizer.zero_grad()
    loss = (weight * x - y).square().mean()
    loss.backward()
    optimizer.step()
    print(f"Step {step + 1:2}  loss {loss.item():.5f}")

print(f"\\nLearned weight: {weight.item():.3f}")
`,
  },
  { id: 'autograd', label: 'PyTorch · Visual autograd', source: autograd },
]
