META = {
    "title": "2D Convolution Layer",
    "topic": "numpy_layers",
    "difficulty": "medium",
    "entry": "conv2d",
    "order": 1,
    "banned": {
        # Each of these is the whole layer (or the sliding windows) in one call;
        # `pad` is out for the same reason as in Zero Border: padding is part
        # of the mechanics.
        "modules": ["scipy", "sklearn", "torch"],
        "names": [
            "pad",
            "convolve",
            "correlate",
            "convolve2d",
            "correlate2d",
            "fftconvolve",
            "sliding_window_view",
            "as_strided",
        ],
    },
    "prereqs": ["numpy_manipulation/pad_border", "numpy_manipulation/block_sum"],
    "next": ["numpy_layers/max_pool2d", "numpy_layers/conv2d_im2col"],
    "hints": [
        "Pad first, the way Zero Border does: allocate zeros of shape "
        "(C_in, H + 2P, W + 2P) and drop x into the middle with slicing.",
        "Loop over output positions (i, j) only. The window "
        "xp[:, i*S : i*S + KH, j*S : j*S + KW] has shape (C_in, KH, KW), and "
        "w * window broadcasts to (C_out, C_in, KH, KW): sum over the last "
        "three axes and you have all C_out outputs for that position at once.",
        "Add the bias at the end with broadcasting: b[:, None, None].",
    ],
    "statement": """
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
""",
}
