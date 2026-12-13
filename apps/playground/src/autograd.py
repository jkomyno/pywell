import json
import time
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


# Trace x = 1 without adding its gradients to the training batch.
def trace():
    x = xs[6].clone().requires_grad_()
    wx, n, y, loss = forward(x, targets[6])
    graph = [x, w, wx, b, n, y, loss]
    grads = torch.autograd.grad(loss, graph)
    return [[node.item(), grad.item()] for node, grad in zip(graph, grads)]


# Train on all nine points with plain gradient descent, showing every fifth step.
before = forward(xs, targets)[2].tolist()
losses = []
steps, lr = 200, 2.0
for step in range(steps + 1):
    _, _, y, loss = forward(xs, targets)
    losses.append(loss.item())
    if step % 5 == 0 or step == steps:
        frame = dict(step=step, steps=steps, nodes=trace(), xs=xs.tolist(), targets=targets.tolist(),
                     before=before, after=y.tolist(), losses=losses)
        print("@autograd " + json.dumps(frame), flush=True)
        time.sleep(0.1)  # Slow down the display so you can follow each update.
    if step < steps:
        loss.backward()
        with torch.no_grad():
            for p in (w, b):
                assert p.grad is not None
                p -= lr * p.grad
                p.grad = None

print(f"loss {losses[0]:.2f} -> {losses[-1]:.1e}  w {w:.4f}  b {b:.4f}")
