import json
import torch

# One neuron, y = tanh(w * x + b), learns w = 2 and b = -1 from nine points.
xs = torch.linspace(-2, 2, 9)
targets = torch.tanh(2 * xs - 1)
w = torch.tensor(-0.5, requires_grad=True)
b = torch.tensor(1.0, requires_grad=True)


def forward(x, target):
    wx = w * x
    n = wx + b
    y = n.tanh()
    return wx, n, y, (y - target).square().mean()


# Backpropagate through x = 1, keeping the gradient of every node.
x = xs[6].clone().requires_grad_()
wx, n, y, loss = forward(x, targets[6])
for node in (wx, n, y, loss):
    node.retain_grad()
loss.backward()
nodes = []
for node in (x, w, wx, b, n, y, loss):
    assert node.grad is not None
    nodes.append([node.item(), node.grad.item()])

# Train on all nine points with plain gradient descent.
w.grad = b.grad = None
before = forward(xs, targets)[2].tolist()
losses = []
for step in range(200):
    loss = forward(xs, targets)[-1]
    losses.append(loss.item())
    loss.backward()
    with torch.no_grad():
        for p in (w, b):
            assert p.grad is not None
            p -= 2 * p.grad
            p.grad = None

_, _, y, loss = forward(xs, targets)
losses.append(loss.item())
print(f"loss {losses[0]:.2f} -> {losses[-1]:.1e}  w {w:.4f}  b {b:.4f}")
result = dict(nodes=nodes, xs=xs.tolist(), targets=targets.tolist(),
              before=before, after=y.tolist(), losses=losses)
print("@autograd " + json.dumps(result))
