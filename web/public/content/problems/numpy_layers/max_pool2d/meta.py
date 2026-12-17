META = {
    "title": "Max Pooling: Forward and Backward",
    "topic": "numpy_layers",
    "difficulty": "medium",
    "entry": "max_pool2d",
    "order": 2,
    "banned": {
        # Each of these hands over the sliding windows (or the whole layer).
        "modules": ["scipy", "sklearn", "torch", "skimage"],
        "names": ["sliding_window_view", "as_strided"],
    },
    "prereqs": ["numpy_layers/conv2d", "numpy_reductions/accumulate_at"],
    "next": ["numpy_layers/conv2d_im2col"],
    "hints": [
        "Forward: loop over output positions (i, j) as in conv2d. The window "
        "x[:, i*S : i*S + size, j*S : j*S + size] has shape (C, size, size), and "
        ".max(axis=(1, 2)) gives all C outputs for that position at once.",
        "Backward, same loop: flatten each channel's window to (C, size*size). "
        "argmax(axis=1) is the first maximum per channel, and np.divmod(k, size) "
        "turns it back into a (row, column) inside the window.",
        "Add, don't assign: dx[np.arange(C), i*S + r, j*S + s] += grad_out[:, i, j]. "
        "With overlapping windows one input is reached from several (i, j), and = "
        "would keep only the last of them.",
    ],
    "statement": """
Implement both passes of a **max-pooling** layer, the CNN layer that shrinks a
feature map by keeping only the strongest response in each window.

**Forward.** `max_pool2d(x, size=2, stride=None)` takes one image with `C`
channels, `x` of shape `(C, H, W)`. A `size x size` window slides over each
channel on its own in steps of `stride`. `stride=None` means `stride = size`:
windows that tile the image without overlapping, so the common `2 x 2` pooling
halves `H` and `W`. Every output value is the largest number in its window, and
the output has shape `(C, H_out, W_out)`:

```
H_out = (H - size) // stride + 1      (W_out likewise)
```

Rows and columns that a whole window no longer fits over are ignored. There is
no padding.

**Backward.** `max_pool2d_backward(x, grad_out, size=2, stride=None)` gets
`grad_out = dL/d(output)`, of shape `(C, H_out, W_out)`, and returns `dL/dx`,
of the shape of `x`. Max is a switch, not a sum: each output copied its value
from one input, the window's maximum, so its whole gradient goes back to that
input and the rest of the window gets nothing from it. Three rules settle the
details:

- **Ties.** If the maximum occurs more than once in a window, the gradient goes
  to the first occurrence in row-major order: the one `np.argmax` of the
  flattened window picks.
- **Overlap.** With `stride < size`, as in AlexNet's `3 x 3` pooling with
  stride 2, one input can be the maximum of several windows. It receives the
  **sum** of their gradients.
- **The rest.** An input that is never a maximum, or lies in no window at all,
  gets 0.

Example: for `x = [[1, 3], [2, 0]]` (one channel) and `grad_out = [[5]]`, the
forward pass gives `[[3]]` and the backward pass `[[0, 5], [0, 0]]`.

Do not modify the inputs. Loops are fine; SciPy, PyTorch and ready-made
sliding-window helpers are not.
""",
}
