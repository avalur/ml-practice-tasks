import heapq
import random
import time

import pytest

from tools.checks import assert_clean


def test_basic_operations(impl):
    heap = impl.MinHeap()
    assert len(heap) == 0
    assert heap.is_empty()
    with pytest.raises(IndexError):
        heap.pop()
    with pytest.raises(IndexError):
        heap.peek()

    heap.push(42)
    assert len(heap) == 1
    assert not heap.is_empty()
    assert heap.peek() == 42
    assert heap.pop() == 42
    assert len(heap) == 0
    assert heap.is_empty()

    for value in (5, 3, 8, 1, 3, -2, 7, 1):
        heap.push(value)

    assert len(heap) == 8
    assert heap.peek() == -2
    drained = [heap.pop() for _ in range(len(heap))]
    assert drained == [-2, 1, 1, 3, 3, 5, 7, 8]
    assert heap.is_empty()
    with pytest.raises(IndexError):
        heap.pop()


def test_comparable_types(impl):
    words = impl.MinHeap()
    for word in ("pear", "apple", "orange", "apple", "banana"):
        words.push(word)
    assert [words.pop() for _ in range(len(words))] == [
        "apple",
        "apple",
        "banana",
        "orange",
        "pear",
    ]

    tasks = impl.MinHeap()
    for item in ((3, "low"), (1, "urgent"), (2, "medium"), (1, "also-urgent")):
        tasks.push(item)
    assert tasks.peek() == (1, "also-urgent")
    assert [tasks.pop() for _ in range(len(tasks))] == [
        (1, "also-urgent"),
        (1, "urgent"),
        (2, "medium"),
        (3, "low"),
    ]


@pytest.mark.parametrize(
    "values",
    [
        [1, 2, 3, 4, 5, 6, 7],
        [7, 6, 5, 4, 3, 2, 1],
        [4, 4, 4, 4, 4],
        [0, -1, 0, -1, 0],
    ],
)
def test_edge_orders(values, impl):
    heap = impl.MinHeap()
    for v in values:
        heap.push(v)
    assert [heap.pop() for _ in range(len(heap))] == sorted(values)


@pytest.mark.parametrize("seed", [0, 17, 2025])
def test_randomized_operations_against_heapq(seed, impl):
    rng = random.Random(seed)
    heap = impl.MinHeap()
    oracle: list[int] = []

    for _ in range(800):
        op = rng.choice(("push", "push", "pop", "peek"))
        if op == "push" or not oracle:
            val = rng.randint(-50, 50)
            heap.push(val)
            heapq.heappush(oracle, val)
        elif op == "pop":
            assert heap.pop() == heapq.heappop(oracle)
        else:
            assert heap.peek() == oracle[0]

        assert len(heap) == len(oracle)
        assert heap.is_empty() == (not oracle)

    while oracle:
        assert heap.pop() == heapq.heappop(oracle)
    assert heap.is_empty()


def test_heaps_are_independent(impl):
    first = impl.MinHeap()
    second = impl.MinHeap()
    first.push(10)
    second.push(2)

    assert first.peek() == 10
    assert second.peek() == 2
    assert first.pop() == 10
    assert first.is_empty()
    assert second.pop() == 2


def test_large_heap_is_logarithmic(impl):
    rng = random.Random(42)
    count = 30_000
    items = list(range(count))
    rng.shuffle(items)

    heap = impl.MinHeap()
    started = time.perf_counter()
    for item in items:
        heap.push(item)
    out = [heap.pop() for _ in range(count)]
    elapsed = time.perf_counter() - started

    assert out == list(range(count))
    assert heap.is_empty()
    assert elapsed < 4.0, f"{count} heap push/pop pairs took {elapsed:.2f}s"


def test_no_banned_constructs(impl_source, banned):
    assert_clean(impl_source, banned)
