import typing as tp


class MinHeap:
    """A binary min-heap backed by a Python list.

    A complete binary tree stored level by level in a 0-indexed list:
    for a node at index ``i``, its parent is at ``(i - 1) // 2``,
    its left child is at ``2 * i + 1``, and its right child is at ``2 * i + 2``.
    Every node is ``<=`` its children, so the minimum element sits at index ``0``.

    ``push(item)`` inserts an item in O(log n) time, ``pop()`` removes and
    returns the smallest item in O(log n) time, and ``peek()`` returns the
    smallest item in O(1) time without removing it. Both ``pop`` and ``peek``
    raise ``IndexError`` when the heap is empty. ``len(heap)`` returns the
    number of elements, and ``is_empty()`` reports whether the heap is empty.
    """

    def __init__(self) -> None:
        raise NotImplementedError("Your code here")

    def _sift_up(self, index: int) -> None:
        """Restore the heap invariant by moving ``index`` up toward the root."""
        raise NotImplementedError("Your code here")

    def _sift_down(self, index: int) -> None:
        """Restore the heap invariant by moving ``index`` down toward the leaves."""
        raise NotImplementedError("Your code here")

    def push(self, item: tp.Any) -> None:
        """Insert ``item`` into the heap in O(log n) time."""
        raise NotImplementedError("Your code here")

    def pop(self) -> tp.Any:
        """Remove and return the smallest item; raise ``IndexError`` if empty."""
        raise NotImplementedError("Your code here")

    def peek(self) -> tp.Any:
        """Return the smallest item without removing it; raise ``IndexError`` if empty."""
        raise NotImplementedError("Your code here")

    def __len__(self) -> int:
        """Return the number of items in the heap."""
        raise NotImplementedError("Your code here")

    def is_empty(self) -> bool:
        """Return whether the heap contains no items."""
        raise NotImplementedError("Your code here")
