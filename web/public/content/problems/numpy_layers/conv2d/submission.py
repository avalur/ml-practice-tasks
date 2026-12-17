import numpy as np


def conv2d(
    x: np.ndarray,
    w: np.ndarray,
    b: np.ndarray,
    stride: int = 1,
    padding: int = 0,
) -> np.ndarray:
    """
    Forward pass of a 2D convolution layer, as in a CNN.

    ``x`` is one image with ``C_in`` channels, shape ``(C_in, H, W)``. ``w``
    holds ``C_out`` kernels, shape ``(C_out, C_in, KH, KW)``: each kernel spans
    **all** input channels. ``b`` is one bias per kernel, shape ``(C_out,)``.

    1. Surround ``x`` with ``padding`` rows/columns of zeros on every side of
       ``H`` and ``W`` (never around the channels).
    2. Slide each kernel over the padded image in steps of ``stride``. At each
       position, output = sum of element-wise products of the kernel and the
       ``(C_in, KH, KW)`` window under it, plus the kernel's bias.

    The output has shape ``(C_out, H_out, W_out)`` with
    ``H_out = (H + 2 * padding - KH) // stride + 1`` (``W_out`` likewise): a
    window that would stick out past the padded edge is not used.

    Deep learning's "convolution" does **not** flip the kernel (strictly, it
    is cross-correlation): output position ``(i, j)`` uses
    ``w[..., u, v] * x_padded[..., i * stride + u, j * stride + v]``.

    Do not modify ``x``.

    :param x: input image, shape (C_in, H, W)
    :param w: kernels, shape (C_out, C_in, KH, KW)
    :param b: biases, shape (C_out,)
    :param stride: step between neighbouring windows, >= 1
    :param padding: zeros added on each side of H and W, >= 0
    :return: feature maps, shape (C_out, H_out, W_out)
    """
    raise NotImplementedError("Your code here")
