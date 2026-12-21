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
        raise NotImplementedError("Your code here")

    def encode(self, text: str) -> list[int]:
        """Encode ``text`` into a list of BPE token IDs."""
        raise NotImplementedError("Your code here")

    def decode(self, ids: tp.Sequence[int]) -> str:
        """Decode a sequence of token IDs back into a UTF-8 string."""
        raise NotImplementedError("Your code here")
