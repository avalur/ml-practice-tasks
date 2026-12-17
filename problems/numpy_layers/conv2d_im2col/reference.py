import numpy as np


def im2col(
    x: np.ndarray,
    kh: int,
    kw: int,
    stride: int = 1,
    padding: int = 0,
) -> np.ndarray:
    """
    Copy every window a ``kh x kw`` kernel visits into one column of a matrix.

    ``x`` has shape ``(C, H, W)``. Pad it with ``padding`` zeros on every side
    of ``H`` and ``W`` and visit the windows exactly as ``conv2d`` does:
    ``H_out = (H + 2 * padding - kh) // stride + 1`` positions down, ``W_out``
    likewise across.

    The result has shape ``(C * kh * kw, H_out * W_out)``:

    * column ``i * W_out + j`` is the window at output position ``(i, j)``
      (positions in row-major order);
    * row ``c * kh * kw + u * kw + v`` holds
      ``x_padded[c, i * stride + u, j * stride + v]``, i.e. a window is
      flattened in the same order ``reshape`` flattens a ``(C, kh, kw)`` kernel.

    No Python iteration: no ``for``/``while`` loops, no comprehensions.
    Do not modify ``x``.

    :param x: input image, shape (C, H, W)
    :param kh: kernel height
    :param kw: kernel width
    :param stride: step between neighbouring windows, >= 1
    :param padding: zeros added on each side of H and W, >= 0
    :return: matrix of shape (C * kh * kw, H_out * W_out), one window per column
    """
    # --- solution: begin ---
    c, h, wd = x.shape
    xp = np.zeros((c, h + 2 * padding, wd + 2 * padding))
    xp[:, padding:padding + h, padding:padding + wd] = x
    h_out = (h + 2 * padding - kh) // stride + 1
    w_out = (wd + 2 * padding - kw) // stride + 1
    u = np.arange(kh)[:, None, None, None]
    v = np.arange(kw)[None, :, None, None]
    i = np.arange(h_out)[None, None, :, None]
    j = np.arange(w_out)[None, None, None, :]
    # Both index arrays broadcast to (kh, kw, H_out, W_out), so the gather has
    # shape (C, kh, kw, H_out, W_out): rows and columns are already in order.
    windows = xp[:, i * stride + u, j * stride + v]
    return windows.reshape(c * kh * kw, h_out * w_out)
    # --- solution: end ---


def conv2d_im2col(
    x: np.ndarray,
    w: np.ndarray,
    b: np.ndarray,
    stride: int = 1,
    padding: int = 0,
) -> np.ndarray:
    """
    The same layer as ``conv2d``, computed as ``im2col`` and one matrix product.

    ``x`` has shape ``(C_in, H, W)``, ``w`` shape ``(C_out, C_in, KH, KW)``,
    ``b`` shape ``(C_out,)``. Output ``(o, i, j)`` is
    ``b[o] + sum over c, u, v of w[o, c, u, v] * x_padded[c, i*stride + u, j*stride + v]``
    (the kernel is not flipped), and the output has shape
    ``(C_out, H_out, W_out)``.

    Call ``im2col``, multiply the kernels flattened to
    ``(C_out, C_in * KH * KW)`` by its result, add the biases and reshape.
    No Python iteration here either. Do not modify ``x``.

    :param x: input image, shape (C_in, H, W)
    :param w: kernels, shape (C_out, C_in, KH, KW)
    :param b: biases, shape (C_out,)
    :param stride: step between neighbouring windows, >= 1
    :param padding: zeros added on each side of H and W, >= 0
    :return: feature maps, shape (C_out, H_out, W_out)
    """
    # --- solution: begin ---
    c_out, _, kh, kw = w.shape
    _, h, wd = x.shape
    h_out = (h + 2 * padding - kh) // stride + 1
    w_out = (wd + 2 * padding - kw) // stride + 1
    cols = im2col(x, kh, kw, stride, padding)
    out = w.reshape(c_out, -1) @ cols + b[:, None]
    return out.reshape(c_out, h_out, w_out)
    # --- solution: end ---
