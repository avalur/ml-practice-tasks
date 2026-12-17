import numpy as np


def max_pool2d(x: np.ndarray, size: int = 2, stride: int | None = None) -> np.ndarray:
    """
    Forward pass of a 2D max-pooling layer.

    ``x`` is one image with ``C`` channels, shape ``(C, H, W)``. A
    ``size x size`` window slides over every channel on its own in steps of
    ``stride``; ``stride=None`` means ``stride = size`` (windows that tile the
    image without overlapping). Each output value is the largest number in its
    window.

    The output has shape ``(C, H_out, W_out)`` with
    ``H_out = (H - size) // stride + 1`` (``W_out`` likewise): rows and columns
    a whole window no longer fits over are ignored. There is no padding.

    Do not modify ``x``.

    :param x: input, shape (C, H, W)
    :param size: window side, 1 <= size <= min(H, W)
    :param stride: step between neighbouring windows, >= 1; None means size
    :return: pooled maps, shape (C, H_out, W_out)
    """
    # --- solution: begin ---
    if stride is None:
        stride = size
    c, h, w = x.shape
    h_out = (h - size) // stride + 1
    w_out = (w - size) // stride + 1
    out = np.empty((c, h_out, w_out), dtype=x.dtype)
    for i in range(h_out):
        for j in range(w_out):
            window = x[:, i * stride:i * stride + size, j * stride:j * stride + size]
            out[:, i, j] = window.max(axis=(1, 2))
    return out
    # --- solution: end ---


def max_pool2d_backward(
    x: np.ndarray,
    grad_out: np.ndarray,
    size: int = 2,
    stride: int | None = None,
) -> np.ndarray:
    """
    Backward pass of the same layer: the gradient of the loss with respect to
    ``x``.

    ``grad_out`` is dL/d(output) for the output ``max_pool2d(x, size, stride)``
    produced, shape ``(C, H_out, W_out)``. Max is a switch, not a sum: each
    output copied its value from one input, the window's maximum, so its whole
    gradient goes back to that input and the rest of the window gets nothing
    from it.

    * Ties: if the maximum occurs more than once in a window, the gradient goes
      to the first occurrence in row-major order (the one ``np.argmax`` of the
      flattened window picks).
    * Overlap: when ``stride < size`` one input can be the maximum of several
      windows; it receives the **sum** of their gradients.
    * An input that is never a maximum, or lies in no window, gets 0.

    Do not modify ``x`` or ``grad_out``.

    :param x: the forward pass's input, shape (C, H, W)
    :param grad_out: gradient w.r.t. the forward output, shape (C, H_out, W_out)
    :param size: window side, as in the forward pass
    :param stride: step, as in the forward pass; None means size
    :return: gradient w.r.t. x, shape (C, H, W)
    """
    # --- solution: begin ---
    if stride is None:
        stride = size
    c, h, w = x.shape
    h_out = (h - size) // stride + 1
    w_out = (w - size) // stride + 1
    dx = np.zeros((c, h, w))
    channels = np.arange(c)
    for i in range(h_out):
        for j in range(w_out):
            window = x[:, i * stride:i * stride + size, j * stride:j * stride + size]
            k = window.reshape(c, -1).argmax(axis=1)  # first maximum per channel
            r, s = np.divmod(k, size)
            # One index per channel, so no duplicates within this assignment;
            # += is what adds up overlapping windows across iterations.
            dx[channels, i * stride + r, j * stride + s] += grad_out[:, i, j]
    return dx
    # --- solution: end ---
