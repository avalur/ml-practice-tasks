import numpy as np
import pytest

from tools.checks import assert_clean


def _first_max(x, ch, top, left, size):
    """(row, col) of the window's maximum; a strict > keeps the first of a tie."""
    best, at = x[ch, top, left], (top, left)
    for u in range(size):
        for v in range(size):
            if x[ch, top + u, left + v] > best:
                best, at = x[ch, top + u, left + v], (top + u, left + v)
    return at


def _out_size(n, size, stride):
    return (n - size) // stride + 1


def _forward_oracle(x, size, stride):
    c, h, w = x.shape
    out = np.zeros((c, _out_size(h, size, stride), _out_size(w, size, stride)))
    for ch in range(c):
        for i in range(out.shape[1]):
            for j in range(out.shape[2]):
                out[ch, i, j] = x[(ch, *_first_max(x, ch, i * stride, j * stride, size))]
    return out


def _backward_oracle(x, grad_out, size, stride):
    dx = np.zeros(x.shape)
    for ch in range(x.shape[0]):
        for i in range(grad_out.shape[1]):
            for j in range(grad_out.shape[2]):
                r, s = _first_max(x, ch, i * stride, j * stride, size)
                dx[ch, r, s] += grad_out[ch, i, j]
    return dx


# (C, H, W, size, stride); stride None = the default, stride = size
CASES = [
    (1, 4, 4, 2, None),
    (3, 6, 8, 2, None),
    (2, 7, 7, 2, None),  # odd size: the last row and column are in no window
    (2, 7, 9, 3, 2),  # overlapping windows, AlexNet-style
    (3, 8, 8, 3, 1),  # heavy overlap
    (2, 9, 9, 2, 3),  # stride > size: gaps between windows
    (4, 5, 5, 1, 1),  # 1x1 pooling is the identity
    (2, 6, 6, 6, None),  # one window over everything: global max pooling
]


def _ids(case):
    c, h, w, size, stride = case
    return f"c{c}_{h}x{w}_k{size}_s{stride if stride is not None else 'default'}"


def _call(fn, *args, size, stride):
    # Leave stride out when it is None, so the default gets exercised too.
    if stride is None:
        return fn(*args, size=size)
    return fn(*args, size=size, stride=stride)


@pytest.mark.parametrize("seed", [0, 1])
@pytest.mark.parametrize("case", CASES, ids=_ids)
def test_forward_matches_oracle(impl, rng_for, seed, case):
    c, h, w, size, stride = case
    x = rng_for(seed).standard_normal((c, h, w))
    expected = _forward_oracle(x, size, stride if stride is not None else size)
    got = np.asarray(_call(impl.max_pool2d, x, size=size, stride=stride))
    assert got.shape == expected.shape
    np.testing.assert_allclose(got, expected)


@pytest.mark.parametrize("seed", [0, 1])
@pytest.mark.parametrize("case", CASES, ids=_ids)
def test_backward_matches_oracle(impl, rng_for, seed, case):
    c, h, w, size, stride = case
    rng = rng_for(seed)
    # Rounded to one decimal so that ties actually happen inside windows.
    x = np.round(rng.standard_normal((c, h, w)), 1)
    s = stride if stride is not None else size
    grad_out = rng.standard_normal((c, _out_size(h, size, s), _out_size(w, size, s)))
    expected = _backward_oracle(x, grad_out, size, s)
    got = np.asarray(_call(impl.max_pool2d_backward, x, grad_out, size=size, stride=stride))
    assert got.shape == x.shape
    np.testing.assert_allclose(got, expected, rtol=1e-12, atol=1e-12)


def test_by_hand_example(impl):
    x = np.arange(16.0).reshape(1, 4, 4)
    np.testing.assert_allclose(impl.max_pool2d(x), [[[5.0, 7.0], [13.0, 15.0]]])


def test_negative_windows_have_negative_maxima(impl):
    # A running maximum that starts at 0 instead of at the window gets this wrong.
    x = -np.arange(1.0, 17.0).reshape(1, 4, 4)
    np.testing.assert_allclose(impl.max_pool2d(x), [[[-1.0, -3.0], [-9.0, -11.0]]])


def test_channels_are_pooled_separately(impl):
    x = np.zeros((2, 2, 2))
    x[0, 0, 1] = 5.0
    x[1, 1, 0] = 7.0
    np.testing.assert_allclose(impl.max_pool2d(x), [[[5.0]], [[7.0]]])


def test_backward_by_hand(impl):
    x = np.array([[[1.0, 3.0], [2.0, 0.0]]])
    got = impl.max_pool2d_backward(x, np.array([[[5.0]]]))
    np.testing.assert_allclose(got, [[[0.0, 5.0], [0.0, 0.0]]])


def test_backward_tie_goes_to_the_first(impl):
    x = np.array([[[1.0, 4.0], [4.0, 4.0]]])
    got = impl.max_pool2d_backward(x, np.array([[[2.0]]]))
    np.testing.assert_allclose(got, [[[0.0, 2.0], [0.0, 0.0]]])


def test_backward_overlapping_windows_add_up(impl):
    # 3x3 windows, stride 2, on a 5x5 image: all four windows contain the
    # centre, and the centre is the maximum of each of them.
    x = np.zeros((1, 5, 5))
    x[0, 2, 2] = 10.0
    grad_out = np.array([[[1.0, 2.0], [3.0, 4.0]]])
    got = impl.max_pool2d_backward(x, grad_out, size=3, stride=2)
    expected = np.zeros((1, 5, 5))
    expected[0, 2, 2] = 10.0
    np.testing.assert_allclose(got, expected)


def test_backward_uncovered_inputs_get_zero(impl, rng_for):
    x = rng_for(3).standard_normal((2, 5, 5))
    got = np.asarray(impl.max_pool2d_backward(x, np.ones((2, 2, 2))))
    np.testing.assert_array_equal(got[:, 4, :], 0.0)
    np.testing.assert_array_equal(got[:, :, 4], 0.0)


@pytest.mark.parametrize("size,stride", [(2, None), (3, 2), (2, 1)])
def test_backward_is_the_derivative_of_forward(impl, rng_for, size, stride):
    # L(x) = sum(grad_out * max_pool2d(x)). With no ties, a tiny nudge never
    # changes which input wins, so central differences are exact up to rounding.
    rng = rng_for(11)
    x = rng.standard_normal((2, 6, 6))
    s = stride if stride is not None else size
    grad_out = rng.standard_normal((2, _out_size(6, size, s), _out_size(6, size, s)))

    def loss(z):
        return float(np.sum(grad_out * _call(impl.max_pool2d, z, size=size, stride=stride)))

    eps = 1e-6
    numeric = np.zeros_like(x)
    for idx in np.ndindex(x.shape):
        step = np.zeros_like(x)
        step[idx] = eps
        numeric[idx] = (loss(x + step) - loss(x - step)) / (2 * eps)
    got = _call(impl.max_pool2d_backward, x, grad_out, size=size, stride=stride)
    np.testing.assert_allclose(got, numeric, atol=1e-6)


def test_inputs_are_not_modified(impl, rng_for):
    rng = rng_for(5)
    x = rng.standard_normal((2, 5, 5))
    grad_out = rng.standard_normal((2, 2, 2))
    x_before, g_before = x.copy(), grad_out.copy()
    impl.max_pool2d(x, size=3, stride=2)
    impl.max_pool2d_backward(x, grad_out, size=3, stride=2)
    np.testing.assert_array_equal(x, x_before)
    np.testing.assert_array_equal(grad_out, g_before)


def test_no_banned_constructs(impl_source, banned):
    assert_clean(impl_source, banned)
