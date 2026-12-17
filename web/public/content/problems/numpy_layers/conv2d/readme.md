# 2D Convolution Layer

**Topic:** `numpy_layers` &nbsp;|&nbsp; **Difficulty:** medium

Implement `conv2d(x, w, b, stride=1, padding=0)` — the forward pass of a
convolution layer, the building block of a CNN.

The input is one image with several channels, `x` of shape `(C_in, H, W)`
(an RGB picture has `C_in = 3`). The layer has `C_out` kernels,
`w` of shape `(C_out, C_in, KH, KW)`, and one bias per kernel, `b` of shape
`(C_out,)`. A kernel always spans **all** input channels: a `3 x 3` kernel on an
RGB image really has `3 x 3 x 3` weights.

1. **Padding.** Surround the image with `padding` rows and columns of zeros on
   every side of `H` and `W` (never around the channels).
2. **Sliding.** Move each kernel over the padded image in steps of `stride`.
   At every position the output is the sum of element-wise products of the
   kernel and the `(C_in, KH, KW)` window under it, plus that kernel's bias.

The result has shape `(C_out, H_out, W_out)`:

```
H_out = (H + 2 * padding - KH) // stride + 1      (W_out likewise)
```

The `//` matters: when the stride does not divide evenly, the last window that
would stick out past the edge is simply not used. For a `28 x 28` input, a
`3 x 3` filter, stride 1 and no padding that is `26 x 26`.

One trap: deep learning's "convolution" does **not** flip the kernel (strictly,
it is cross-correlation). Output `(o, i, j)` is

```
b[o] + sum over c, u, v of  w[o, c, u, v] * x_padded[c, i * stride + u, j * stride + v]
```

Do not modify `x`. Loops are fine here; `np.pad`, SciPy and every ready-made
convolution or sliding-window helper are not.

## Constraints

- Forbidden modules: scipy, sklearn, torch
- Forbidden functions: pad, convolve, correlate, convolve2d, correlate2d, fftconvolve, sliding_window_view, as_strided

## How to run

```bash
pytest tasks/numpy_layers/conv2d
```
Edit `submission.py` until every test passes.
