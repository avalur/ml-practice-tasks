META = {
    "title": "Binary Min-Heap",
    "topic": "py_datastructures",
    "difficulty": "easy",
    "entry": "MinHeap",
    "order": 7,
    "py_deps": [],
    "banned": {
        "modules": ["heapq", "queue", "bisect"],
        "names": ["sorted", "sort"],
    },
    "next": ["py_datastructures/merge_kway"],
    "hints": [
        "Store the complete binary tree in a flat Python list: for index i, parent is (i - 1) // 2 and children are 2 * i + 1 and 2 * i + 2.",
        "push(item): append to the end of the list, then sift up — swap with the parent while the node is smaller than its parent.",
        "pop(): save index 0, move the last element into index 0 (or just pop it if only one element remained), then sift down — repeatedly swap with the smaller child while a child is smaller.",
    ],
    "statement": """
Implement a binary min-heap class named `MinHeap` backed by a plain Python list.

A binary heap is a complete binary tree stored level by level in an array: the
root is at index `0`, and for a node at index `i`:

- parent is at `(i - 1) // 2` (for `i > 0`),
- left child is at `2 * i + 1`,
- right child is at `2 * i + 2`.

Every node must be less than or equal to its children (the min-heap property),
so the smallest element is always at the root.

Provide `push(item)`, `pop()`, `peek()`, `is_empty()`, and `__len__` (so
`len(heap)` works). `push` inserts an item in O(log n) time; `pop` removes and
returns the smallest item in O(log n) time; `peek` returns the smallest item in
O(1) time without removing it. Both `pop` and `peek` raise `IndexError` on an
empty heap. Items can be any mutually comparable values (numbers, strings,
tuples, with duplicates allowed).

Do not use `heapq`, `queue`, `bisect`, `sorted`, or `list.sort`.
""",
}
