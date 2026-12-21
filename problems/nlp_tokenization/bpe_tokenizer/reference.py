import typing as tp


class BPETokenizer:
    """
    A byte-level Byte Pair Encoding (BPE) tokenizer.

    Base vocabulary: token IDs ``0..255`` represent the 256 raw UTF-8 byte
    values ``bytes([i])``. Training learns up to ``vocab_size - 256`` merge
    rules, assigning new token IDs ``256, 257, ...`` in order.

    Attributes:
        merges: ``dict[tuple[int, int], int]`` mapping each learned pair
            ``(a, b)`` to its merged token ID ``256 + step``.
        vocab: ``dict[int, bytes]`` mapping every token ID to its byte sequence.

    Rules:
    * ``train(text, vocab_size)`` raises ``ValueError`` when
      ``vocab_size < 256``. It always resets ``self.merges`` and ``self.vocab``
      before training on ``list(text.encode("utf-8"))``.
    * In each training round, count every adjacent pair ``(ids[i], ids[i + 1])``
      for ``0 <= i < len(ids) - 1``. If fewer than 2 tokens remain, stop early.
    * Choose the highest-frequency pair; break ties by the **lexicographically
      smallest** pair ``(a, b)`` (smallest ``a``, then smallest ``b``).
    * Merge occurrences of the chosen pair in a single **left-to-right**
      non-overlapping pass (e.g. ``[1, 1, 1]`` with ``(1, 1) -> 256`` becomes
      ``[256, 1]``, and ``[1, 1, 1, 1]`` becomes ``[256, 256]``).
    * ``encode(text)`` starts from ``list(text.encode("utf-8"))`` and
      repeatedly finds the adjacent pair currently present in the sequence that
      has the **lowest merged token ID** in ``self.merges``, merging all its
      non-overlapping left-to-right occurrences, until no adjacent pair is in
      ``self.merges``.
    * ``decode(ids)`` joins ``self.vocab[i]`` for ``i`` in ``ids`` and decodes
      as UTF-8 with ``errors="replace"`` so invalid byte sequences produce
      ``"\\ufffd"`` instead of raising ``UnicodeDecodeError``.
    """

    def __init__(self) -> None:
        self.merges: dict[tuple[int, int], int] = {}
        self.vocab: dict[int, bytes] = {i: bytes([i]) for i in range(256)}

    def train(self, text: str, vocab_size: int) -> None:
        """Learn up to ``vocab_size - 256`` BPE merges from ``text``."""
        # --- solution: begin ---
        if vocab_size < 256:
            raise ValueError("vocab_size must be at least 256")

        self.merges = {}
        self.vocab = {i: bytes([i]) for i in range(256)}

        ids = list(text.encode("utf-8"))
        num_merges = vocab_size - 256

        for step in range(num_merges):
            if len(ids) < 2:
                break
            counts: dict[tuple[int, int], int] = {}
            for pair in zip(ids, ids[1:]):
                counts[pair] = counts.get(pair, 0) + 1
            best_pair = min(counts, key=lambda p: (-counts[p], p))
            new_id = 256 + step

            merged: list[int] = []
            i = 0
            n = len(ids)
            while i < n:
                if i + 1 < n and ids[i] == best_pair[0] and ids[i + 1] == best_pair[1]:
                    merged.append(new_id)
                    i += 2
                else:
                    merged.append(ids[i])
                    i += 1
            ids = merged

            self.merges[best_pair] = new_id
            self.vocab[new_id] = self.vocab[best_pair[0]] + self.vocab[best_pair[1]]
        # --- solution: end ---

    def encode(self, text: str) -> list[int]:
        """Encode ``text`` into a list of BPE token IDs."""
        # --- solution: begin ---
        ids = list(text.encode("utf-8"))
        while len(ids) >= 2:
            best_pair: tuple[int, int] | None = None
            best_rank: int | None = None
            for pair in zip(ids, ids[1:]):
                rank = self.merges.get(pair)
                if rank is not None and (best_rank is None or rank < best_rank):
                    best_rank = rank
                    best_pair = pair
            if best_pair is None or best_rank is None:
                break

            merged: list[int] = []
            i = 0
            n = len(ids)
            while i < n:
                if i + 1 < n and ids[i] == best_pair[0] and ids[i + 1] == best_pair[1]:
                    merged.append(best_rank)
                    i += 2
                else:
                    merged.append(ids[i])
                    i += 1
            ids = merged
        return ids
        # --- solution: end ---

    def decode(self, ids: tp.Sequence[int]) -> str:
        """Decode a sequence of token IDs back into a UTF-8 string."""
        # --- solution: begin ---
        raw = b"".join(self.vocab[i] for i in ids)
        return raw.decode("utf-8", errors="replace")
        # --- solution: end ---
