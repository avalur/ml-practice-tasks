import ast

import numpy as np
import pytest

from tools.checks import assert_clean


def _out_size(n, k, stride, padding):
    return (n + 2 * padding - k) // stride + 1


def _im2col_oracle(x, kh, kw, stride, padding):
    """Fill the matrix one element at a time; a position in the padding reads 0."""
    c, h, wd = x.shape
    h_out = _out_size(h, kh, stride, padding)
    w_out = _out_size(wd, kw, stride, padding)
    cols = np.zeros((c * kh * kw, h_out * w_out))
    for ch in range(c):
        for u in range(kh):
            for v in range(kw):
                for i in range(h_out):
                    for j in range(w_out):
                        r = i * stride + u - padding
                        s = j * stride + v - padding
                        if 0 <= r < h and 0 <= s < wd:
                            cols[(ch * kh + u) * kw + v, i * w_out + j] = x[ch, r, s]
    return cols


def _conv_oracle(x, w, b, stride, padding):
    """Every multiply-add spelled out, independently of any matrix layout."""
    c_out, c_in, kh, kw = w.shape
    _, h, wd = x.shape
    h_out = _out_size(h, kh, stride, padding)
    w_out = _out_size(wd, kw, stride, padding)
    out = np.zeros((c_out, h_out, w_out))
    for o in range(c_out):
        for i in range(h_out):
            for j in range(w_out):
                acc = float(b[o])
                for c in range(c_in):
                    for u in range(kh):
                        for v in range(kw):
                            r = i * stride + u - padding
                            s = j * stride + v - padding
                            if 0 <= r < h and 0 <= s < wd:
                                acc += w[o, c, u, v] * x[c, r, s]
                out[o, i, j] = acc
    return out


# (C_in, H, W, C_out, (KH, KW), stride, padding)
CASES = [
    (1, 5, 5, 1, (3, 3), 1, 0),
    (3, 7, 6, 2, (3, 3), 1, 1),  # RGB-like input, "same" padding
    (2, 8, 8, 4, (2, 2), 2, 0),
    (3, 9, 7, 2, (3, 3), 2, 1),
    (2, 7, 7, 3, (5, 5), 3, 2),  # stride does not divide evenly: the floor
    (2, 6, 8, 2, (2, 3), 1, 1),  # non-square kernel on a non-square image
    (4, 5, 5, 3, (1, 1), 1, 0),  # 1x1 convolution mixes channels only
    (2, 4, 5, 3, (4, 5), 1, 0),  # kernel as big as the image: a single window
]


def _ids(case):
    return "cin{}_{}x{}_cout{}_k{}x{}_s{}_p{}".format(*case[:4], *case[4], *case[5:])


@pytest.mark.parametrize("seed", [0, 1])
@pytest.mark.parametrize("case", CASES, ids=_ids)
def test_im2col_matches_oracle(impl, rng_for, seed, case):
    c_in, h, wd, _, (kh, kw), stride, padding = case
    x = rng_for(seed).standard_normal((c_in, h, wd))
    expected = _im2col_oracle(x, kh, kw, stride, padding)
    got = np.asarray(impl.im2col(x, kh, kw, stride=stride, padding=padding))
    assert got.shape == expected.shape
    np.testing.assert_array_equal(got, expected)


@pytest.mark.parametrize("seed", [0, 1])
@pytest.mark.parametrize("case", CASES, ids=_ids)
def test_conv_matches_oracle(impl, rng_for, seed, case):
    c_in, h, wd, c_out, (kh, kw), stride, padding = case
    rng = rng_for(seed)
    x = rng.standard_normal((c_in, h, wd))
    w = rng.standard_normal((c_out, c_in, kh, kw))
    b = rng.standard_normal(c_out)
    expected = _conv_oracle(x, w, b, stride, padding)
    got = np.asarray(impl.conv2d_im2col(x, w, b, stride=stride, padding=padding))
    assert got.shape == expected.shape
    np.testing.assert_allclose(got, expected, rtol=1e-9, atol=1e-9)


def test_im2col_by_hand(impl):
    x = np.arange(9.0).reshape(1, 3, 3)
    got = impl.im2col(x, 2, 2)
    np.testing.assert_array_equal(
        got,
        [
            [0, 1, 3, 4],  # u=0, v=0: top-left of each window
            [1, 2, 4, 5],  # u=0, v=1
            [3, 4, 6, 7],  # u=1, v=0
            [4, 5, 7, 8],  # u=1, v=1
        ],
    )


def test_im2col_channel_is_the_slowest_row_index(impl):
    # Two channels, a 1x1 kernel: rows are the channels, columns the pixels.
    x = np.stack([np.arange(4.0).reshape(2, 2), -np.arange(4.0).reshape(2, 2)])
    np.testing.assert_array_equal(impl.im2col(x, 1, 1), [[0, 1, 2, 3], [0, -1, -2, -3]])


def test_im2col_padding_reads_zeros(impl):
    x = np.array([[[1.0, 2.0], [3.0, 4.0]]])
    got = np.asarray(impl.im2col(x, 2, 2, padding=1))
    assert got.shape == (4, 9)
    np.testing.assert_array_equal(got[:, 0], [0, 0, 0, 1])  # top-left corner
    np.testing.assert_array_equal(got[:, 4], [1, 2, 3, 4])  # the centre window
    np.testing.assert_array_equal(got[:, 8], [4, 0, 0, 0])  # bottom-right corner


def test_conv_kernel_is_not_flipped(impl):
    x = np.zeros((1, 5, 5))
    x[0, 2, 2] = 1.0
    k = np.arange(1.0, 10.0).reshape(3, 3)
    got = impl.conv2d_im2col(x, k[None, None], np.zeros(1))
    np.testing.assert_allclose(got[0], k[::-1, ::-1])


def test_realistic_layer_size(impl, rng_for):
    # 16 kernels 3x3 over an 8-channel 32x32 map, "same" padding. The oracle
    # here loops over the 9 kernel offsets only, so it stays fast.
    rng = rng_for(2)
    x = rng.standard_normal((8, 32, 32))
    w = rng.standard_normal((16, 8, 3, 3))
    b = rng.standard_normal(16)
    xp = np.zeros((8, 34, 34))
    xp[:, 1:33, 1:33] = x
    expected = np.zeros((16, 32, 32)) + b[:, None, None]
    for u in range(3):
        for v in range(3):
            expected += np.einsum("oc,chw->ohw", w[:, :, u, v], xp[:, u:u + 32, v:v + 32])
    got = impl.conv2d_im2col(x, w, b, stride=1, padding=1)
    np.testing.assert_allclose(got, expected, rtol=1e-9, atol=1e-9)


def test_input_is_not_modified(impl, rng_for):
    rng = rng_for(7)
    x = rng.standard_normal((2, 5, 5))
    before = x.copy()
    impl.im2col(x, 3, 3, stride=1, padding=2)
    impl.conv2d_im2col(x, rng.standard_normal((1, 2, 3, 3)), np.zeros(1), stride=2, padding=2)
    np.testing.assert_array_equal(x, before)


def test_no_banned_constructs(impl_source, banned):
    assert_clean(impl_source, banned)


def test_no_comprehensions(impl_source):
    # `loops` in META bans for/while statements only (the py_* tasks rely on
    # comprehensions staying legal), so this task checks them itself: a
    # comprehension over the output positions is the same loop in one line.
    kinds = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
    found = sorted({type(n).__name__ for n in ast.walk(ast.parse(impl_source)) if isinstance(n, kinds)})
    assert not found, "Python iteration is not allowed in this task, found: " + ", ".join(found)
