import time
import torch

# One neuron, y = tanh(w * x + b), learns w = 2 and b = -1 from nine points.
xs = torch.linspace(-2, 2, 9)
targets = torch.tanh(2 * xs - 1)
w = torch.tensor(-0.5, requires_grad=True)
b = torch.tensor(1.0, requires_grad=True)
steps, lr = 200, 2.0


def mean_squared_error() -> torch.Tensor:
    y = torch.tanh(w * xs + b)
    return (y - targets).square().mean()


# Each "@loss step steps loss" line adds a point to the live loss plot.
loss = mean_squared_error()
initial = loss.item()
print("@loss", 0, steps, loss.item(), flush=True)

for step in range(1, steps + 1):
    time.sleep(0.02)  # Slow down training so you can follow the plot.
    loss.backward()
    with torch.no_grad():
        for p in (w, b):
            assert p.grad is not None
            p -= lr * p.grad
            p.grad = None
    loss = mean_squared_error()
    print("@loss", step, steps, loss.item(), flush=True)

print(f"loss {initial:.2f} -> {loss.item():.1e}  w {w:.4f}  b {b:.4f}")
