import numpy as np
import pytest

from tools.checks import assert_clean


def _oracle(x, w, b, stride, padding):
    """Every multiply-add spelled out; a position in the padding reads 0."""
    c_out, c_in, kh, kw = w.shape
    _, h, wd = x.shape
    h_out = (h + 2 * padding - kh) // stride + 1
    w_out = (wd + 2 * padding - kw) // stride + 1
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
]


@pytest.mark.parametrize("seed", [0, 1])
@pytest.mark.parametrize("case", CASES, ids=lambda c: "cin{}_{}x{}_cout{}_k{}x{}_s{}_p{}".format(*c[:4], *c[4], *c[5:]))
def test_matches_oracle(impl, rng_for, seed, case):
    c_in, h, wd, c_out, (kh, kw), stride, padding = case
    rng = rng_for(seed)
    x = rng.standard_normal((c_in, h, wd))
    w = rng.standard_normal((c_out, c_in, kh, kw))
    b = rng.standard_normal(c_out)
    expected = _oracle(x, w, b, stride, padding)
    got = np.asarray(impl.conv2d(x, w, b, stride=stride, padding=padding))
    assert got.shape == expected.shape
    np.testing.assert_allclose(got, expected, rtol=1e-9, atol=1e-9)


def test_by_hand_example(impl):
    # A 2x2 window of ones with stride 2 sums each block of four, then adds 1.
    x = np.arange(16.0).reshape(1, 4, 4)
    w = np.ones((1, 1, 2, 2))
    got = impl.conv2d(x, w, np.array([1.0]), stride=2)
    np.testing.assert_allclose(got, [[[11.0, 19.0], [43.0, 51.0]]])


def test_output_size_from_the_lecture(impl):
    # Filter 3, input 28, stride 1, padding 0: (28 - 3 + 0) / 1 + 1 = 26.
    x = np.ones((1, 28, 28))
    got = impl.conv2d(x, np.ones((1, 1, 3, 3)), np.zeros(1))
    assert got.shape == (1, 26, 26)
    np.testing.assert_allclose(got, np.full((1, 26, 26), 9.0))


def test_kernel_is_not_flipped(impl):
    # A single 1 in the middle: true convolution would copy the kernel as is,
    # cross-correlation (what CNNs compute) copies it rotated by 180 degrees.
    x = np.zeros((1, 5, 5))
    x[0, 2, 2] = 1.0
    k = np.arange(1.0, 10.0).reshape(3, 3)
    got = impl.conv2d(x, k[None, None], np.zeros(1))
    np.testing.assert_allclose(got[0], k[::-1, ::-1])


def test_padding_reads_zeros_at_the_corners(impl):
    x = np.ones((1, 3, 3))
    got = impl.conv2d(x, np.ones((1, 1, 3, 3)), np.zeros(1), padding=1)
    np.testing.assert_allclose(got[0], [[4, 6, 4], [6, 9, 6], [4, 6, 4]])


def test_bias_is_per_kernel(impl):
    x = np.ones((2, 4, 4))
    got = impl.conv2d(x, np.zeros((3, 2, 3, 3)), np.array([-1.0, 0.0, 2.5]))
    np.testing.assert_allclose(got, np.array([-1.0, 0.0, 2.5])[:, None, None] * np.ones((3, 2, 2)))


def test_input_is_not_modified(impl, rng_for):
    rng = rng_for(7)
    x = rng.standard_normal((2, 5, 5))
    before = x.copy()
    impl.conv2d(x, rng.standard_normal((1, 2, 3, 3)), np.zeros(1), stride=1, padding=2)
    np.testing.assert_array_equal(x, before)


def test_no_banned_constructs(impl_source, banned):
    assert_clean(impl_source, banned)
