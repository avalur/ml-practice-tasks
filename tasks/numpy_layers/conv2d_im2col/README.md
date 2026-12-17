# Convolution as One Matrix Product (im2col)

**Topic:** `numpy_layers` &nbsp;|&nbsp; **Difficulty:** hard

`conv2d` slides the kernels over the image in a Python loop, one output
position at a time. Real frameworks don't. They copy every window into one
column of a big matrix (**im2col**, "image to columns") and then compute the
whole layer as **one matrix product**, which BLAS and GPUs do far faster than
any loop. The price is memory: each input value is copied into as many as
`KH * KW` columns.

Implement two functions with **no Python iteration at all**: no `for`/`while`
loops and no comprehensions.

**1. `im2col(x, kh, kw, stride=1, padding=0)`.** `x` has shape `(C, H, W)`.
Pad it with zeros and visit the windows exactly as `conv2d` does, at
`H_out x W_out` positions:

```
H_out = (H + 2 * padding - kh) // stride + 1      (W_out likewise)
```

Return a matrix of shape `(C * kh * kw, H_out * W_out)`, one window per column:

- column `i * W_out + j` is the window at output position `(i, j)`, positions
  in row-major order;
- row `c * kh * kw + u * kw + v` holds `x_padded[c, i * stride + u, j * stride + v]`.

The row order is the order in which `reshape` flattens a `(C, kh, kw)` kernel,
and that is what makes step 2 a single product. For a one-channel `3 x 3` image
holding `0 … 8`, with `kh = kw = 2`, stride 1 and no padding, there are four
windows and `im2col` returns

```
[[0, 1, 3, 4],      u = 0, v = 0
 [1, 2, 4, 5],      u = 0, v = 1
 [3, 4, 6, 7],      u = 1, v = 0
 [4, 5, 7, 8]]      u = 1, v = 1
```

**2. `conv2d_im2col(x, w, b, stride=1, padding=0)`.** The same layer as
`conv2d`: `w` of shape `(C_out, C_in, KH, KW)`, `b` of shape `(C_out,)`, output
of shape `(C_out, H_out, W_out)`, kernel not flipped. Compute it as `im2col`
followed by one matrix product with the kernels flattened to
`(C_out, C_in * KH * KW)`, then add the biases and reshape.

Do not modify `x`. `np.pad`, `sliding_window_view`, `as_strided` and ready-made
convolutions are off limits, and so are `np.vectorize`, `np.apply_along_axis`
and `map`, which are loops in disguise.

## Constraints

- Forbidden modules: scipy, sklearn, torch
- Forbidden functions: pad, convolve, correlate, convolve2d, correlate2d, fftconvolve, sliding_window_view, as_strided, vectorize, frompyfunc, apply_along_axis, map
- Explicit `for`/`while` loops are not allowed (vectorize it)

## How to run

```bash
pytest tasks/numpy_layers/conv2d_im2col
```
Edit `submission.py` until every test passes.
