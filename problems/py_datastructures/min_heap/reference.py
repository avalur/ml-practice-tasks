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
        # --- solution: begin ---
        self._data: list[tp.Any] = []
        # --- solution: end ---

    def _sift_up(self, index: int) -> None:
        """Restore the heap invariant by moving ``index`` up toward the root."""
        # --- solution: begin ---
        while index > 0:
            parent = (index - 1) // 2
            if self._data[index] < self._data[parent]:
                self._data[index], self._data[parent] = self._data[parent], self._data[index]
                index = parent
            else:
                break
        # --- solution: end ---

    def _sift_down(self, index: int) -> None:
        """Restore the heap invariant by moving ``index`` down toward the leaves."""
        # --- solution: begin ---
        n = len(self._data)
        while True:
            left = 2 * index + 1
            right = 2 * index + 2
            smallest = index
            if left < n and self._data[left] < self._data[smallest]:
                smallest = left
            if right < n and self._data[right] < self._data[smallest]:
                smallest = right
            if smallest == index:
                break
            self._data[index], self._data[smallest] = self._data[smallest], self._data[index]
            index = smallest
        # --- solution: end ---

    def push(self, item: tp.Any) -> None:
        """Insert ``item`` into the heap in O(log n) time."""
        # --- solution: begin ---
        self._data.append(item)
        self._sift_up(len(self._data) - 1)
        # --- solution: end ---

    def pop(self) -> tp.Any:
        """Remove and return the smallest item; raise ``IndexError`` if empty."""
        # --- solution: begin ---
        if not self._data:
            raise IndexError("pop from empty heap")
        last = self._data.pop()
        if not self._data:
            return last
        root = self._data[0]
        self._data[0] = last
        self._sift_down(0)
        return root
        # --- solution: end ---

    def peek(self) -> tp.Any:
        """Return the smallest item without removing it; raise ``IndexError`` if empty."""
        # --- solution: begin ---
        if not self._data:
            raise IndexError("peek from empty heap")
        return self._data[0]
        # --- solution: end ---

    def __len__(self) -> int:
        """Return the number of items in the heap."""
        # --- solution: begin ---
        return len(self._data)
        # --- solution: end ---

    def is_empty(self) -> bool:
        """Return whether the heap contains no items."""
        # --- solution: begin ---
        return not self._data
        # --- solution: end ---
