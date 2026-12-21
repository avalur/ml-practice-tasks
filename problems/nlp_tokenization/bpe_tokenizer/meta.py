META = {
    "title": "Byte Pair Encoding (BPE) Tokenizer",
    "topic": "nlp_tokenization",
    "difficulty": "medium",
    "entry": "BPETokenizer",
    "order": 1,
    "py_deps": [],
    "banned": {
        "modules": [
            "tiktoken",
            "sentencepiece",
            "tokenizers",
            "transformers",
            "minbpe",
            "regex",
        ],
    },
    "hints": [
        "Write two small helpers first: one that counts every adjacent pair "
        "(ids[i], ids[i + 1]) in a token list, and one that scans left to right "
        "replacing each non-overlapping occurrence of pair with new_id (advancing "
        "by 2 on a match, 1 otherwise).",
        "In train(), pick the next pair with "
        "min(counts, key=lambda p: (-counts[p], p)) so ties break toward the "
        "lexicographically smallest pair (a, b), and update self.vocab[new_id] = "
        "self.vocab[p[0]] + self.vocab[p[1]].",
        "In encode(), start from list(text.encode('utf-8')) and loop while at "
        "least 2 tokens remain: find the adjacent pair in the current list with "
        "the smallest rank self.merges.get(pair, float('inf')); stop once no "
        "present pair is in self.merges.",
    ],
    "statement": """
Build a byte-level **Byte Pair Encoding (BPE)** tokenizer — the subword
compression algorithm behind GPT-2, GPT-4, and modern LLMs.

Raw Unicode strings have over 150,000 code points, while raw UTF-8 bytes make
sequences too long. Byte-level BPE starts with the 256 single-byte tokens
`0..255` (`bytes([i])`) and iteratively merges the most frequent adjacent pair
of tokens into a brand-new token ID `256, 257, …` until the target `vocab_size`
is reached.

Implement `BPETokenizer` with two public attributes (`self.merges` and
`self.vocab`, already initialized to `{}` and `{i: bytes([i]) for i in range(256)}`)
and three methods:

- `train(text, vocab_size)` — raise `ValueError` if `vocab_size < 256`;
  reset `self.merges` and `self.vocab` to the base 256-byte state; encode `text`
  to UTF-8 bytes (`list(text.encode("utf-8"))`); and perform up to
  `vocab_size - 256` merge rounds (`new_id = 256, 257, …`):
  1. Count every adjacent pair `(ids[i], ids[i + 1])` for `0 <= i < len(ids) - 1`.
     If fewer than 2 tokens remain (no adjacent pairs), stop early.
  2. Pick the most frequent pair. Break ties by choosing the **lexicographically
     smallest** pair `(a, b)` (smallest `a`, then smallest `b`).
  3. Replace occurrences of that pair with `new_id` in a single **left-to-right**
     non-overlapping pass (so `[1, 1, 1]` with `(1, 1) -> 256` becomes `[256, 1]`).
  4. Store `self.merges[pair] = new_id` and
     `self.vocab[new_id] = self.vocab[pair[0]] + self.vocab[pair[1]]`.

- `encode(text)` — turn `text` into a list of token IDs. Start from
  `list(text.encode("utf-8"))` and repeatedly merge the adjacent pair currently
  present in the sequence that has the **lowest merged token ID** in
  `self.merges` (the earliest merge learned during `train`), using the same
  left-to-right non-overlapping pass, until no adjacent pair appears in
  `self.merges`.

- `decode(ids)` — concatenate `self.vocab[i]` for every `i` in `ids` and decode
  the resulting bytes as UTF-8 with `errors="replace"` (invalid byte sequences
  turn into the replacement character `\\ufffd`, never raising `UnicodeDecodeError`).
""",
}
