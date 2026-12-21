from collections import Counter
import random

import pytest

from tools.checks import assert_clean


def _oracle_merge(seq: list[int], pair: tuple[int, int], new_id: int) -> list[int]:
    out: list[int] = []
    idx = 0
    while idx < len(seq):
        if idx + 1 < len(seq) and (seq[idx], seq[idx + 1]) == pair:
            out.append(new_id)
            idx += 2
        else:
            out.append(seq[idx])
            idx += 1
    return out


def _oracle_train(text: str, vocab_size: int) -> tuple[dict[tuple[int, int], int], dict[int, bytes]]:
    merges: dict[tuple[int, int], int] = {}
    vocab: dict[int, bytes] = {b: bytes([b]) for b in range(256)}
    tokens = list(text.encode("utf-8"))
    for k in range(vocab_size - 256):
        if len(tokens) < 2:
            break
        pair_counts = Counter((tokens[j], tokens[j + 1]) for j in range(len(tokens) - 1))
        chosen = sorted(pair_counts.items(), key=lambda item: (-item[1], item[0]))[0][0]
        new_tok = 256 + k
        tokens = _oracle_merge(tokens, chosen, new_tok)
        merges[chosen] = new_tok
        vocab[new_tok] = vocab[chosen[0]] + vocab[chosen[1]]
    return merges, vocab


def _oracle_encode(text: str, merges: dict[tuple[int, int], int]) -> list[int]:
    tokens = list(text.encode("utf-8"))
    # Applying learned merges strictly in rank order is mathematically
    # equivalent to picking the lowest-rank present pair each round.
    for pair, new_tok in sorted(merges.items(), key=lambda kv: kv[1]):
        if len(tokens) < 2:
            break
        tokens = _oracle_merge(tokens, pair, new_tok)
    return tokens


def _oracle_decode(ids: list[int], vocab: dict[int, bytes]) -> str:
    return b"".join(vocab[i] for i in ids).decode("utf-8", errors="replace")


def test_hand_worked_wikipedia_example(impl):
    # Classic BPE example "aaabdaaabac":
    # Round 0: ('a','a') count 4 -> 256 => [256, 97, 98, 100, 256, 97, 98, 97, 99]
    # Round 1: tie between (97, 98) and (256, 97) (both count 2);
    #          lexicographically smallest is (97, 98) -> 257 => [256, 257, 100, 256, 257, 97, 99]
    # Round 2: (256, 257) count 2 -> 258 => [258, 100, 258, 97, 99]
    tok = impl.BPETokenizer()
    tok.train("aaabdaaabac", vocab_size=259)

    assert tok.merges == {
        (97, 97): 256,
        (97, 98): 257,
        (256, 257): 258,
    }
    assert tok.vocab[256] == b"aa"
    assert tok.vocab[257] == b"ab"
    assert tok.vocab[258] == b"aaab"
    assert tok.encode("aaabdaaabac") == [258, 100, 258, 97, 99]
    assert tok.decode([258, 100, 258, 97, 99]) == "aaabdaaabac"


def test_overlapping_runs_merge_left_to_right(impl):
    tok = impl.BPETokenizer()
    tok.train("aaaaa", vocab_size=257)
    assert tok.merges == {(97, 97): 256}
    assert tok.encode("aaa") == [256, 97]
    assert tok.encode("aaaa") == [256, 256]
    assert tok.encode("aaaaa") == [256, 256, 97]
    assert tok.decode([256, 256, 97]) == "aaaaa"


def test_tie_breaking_uses_lexicographical_order(impl):
    # "ba" appears before "ab" in the text; both occur twice, while every other
    # adjacent pair occurs once. Lexicographical tie-break must pick (97, 98) = "ab"
    # over (98, 97) = "ba".
    tok = impl.BPETokenizer()
    tok.train("ba1ba2ab3ab", vocab_size=257)
    assert tok.merges == {(97, 98): 256}
    assert tok.vocab[256] == b"ab"


def test_encode_respects_merge_priority_order(impl):
    # Train so that (b, c) -> 256 (count 4) is learned BEFORE (a, b) -> 257 (count 2),
    # with unique separators so no separator pair repeats.
    # On "abc", both (a, b) and (b, c) exist, so encode MUST merge (b, c) first -> [97, 256].
    corpus = "bc1bc2bc3bc4ab5ab"
    tok = impl.BPETokenizer()
    tok.train(corpus, vocab_size=258)
    assert tok.merges[(98, 99)] == 256
    assert tok.merges[(97, 98)] == 257
    assert tok.encode("abc") == [97, 256]
    assert tok.decode(tok.encode("abc")) == "abc"


def test_utf8_multibyte_and_emoji_roundtrip(impl):
    corpus = (
        "Καλημέρα! 👋 Καλημέρα! 👋 "
        "Привет, мир! Привет, мир! "
        "こんにちは こんにちは "
        "tokenization tokenization"
    )
    tok = impl.BPETokenizer()
    tok.train(corpus, vocab_size=280)

    for sample in [
        corpus,
        "Καλημέρα 👋",
        "Привет!",
        "こんにちは!",
        "🎉🚀🧠",
        "unseen text with émojis ✨",
    ]:
        ids = tok.encode(sample)
        assert tok.decode(ids) == sample

    # Byte-level BPE must actually compress the repeated UTF-8 text.
    assert len(tok.encode(corpus)) < len(corpus.encode("utf-8"))


def test_decode_invalid_utf8_uses_replacement_char(impl):
    tok = impl.BPETokenizer()
    assert tok.decode([128]) == "\ufffd"
    assert tok.decode([97, 255, 98]) == "a\ufffdb"
    assert tok.decode([]) == ""


def test_edge_cases_and_retraining(impl):
    tok = impl.BPETokenizer()

    # Untrained tokenizer works as a plain UTF-8 byte tokenizer.
    assert tok.encode("") == []
    assert tok.encode("Hi!") == list(b"Hi!")
    assert tok.decode(list(b"Hi!")) == "Hi!"

    # vocab_size < 256 must raise ValueError.
    with pytest.raises(ValueError):
        tok.train("hello", vocab_size=255)
    with pytest.raises(ValueError):
        tok.train("hello", vocab_size=0)

    # vocab_size == 256 learns zero merges.
    tok.train("hello hello", vocab_size=256)
    assert tok.merges == {}
    assert len(tok.vocab) == 256
    assert tok.encode("hello") == list(b"hello")

    # Empty and single-byte corpora stop early with 0 merges.
    for short in ["", "x"]:
        tok.train(short, vocab_size=270)
        assert tok.merges == {}
        assert len(tok.vocab) == 256

    # Stops early once the entire corpus collapses into a single token.
    tok.train("abab", vocab_size=300)
    assert tok.merges == {(97, 98): 256, (256, 256): 257}
    assert tok.encode("abab") == [257]

    # Calling train() again resets merges and vocab cleanly.
    tok.train("xyxy", vocab_size=257)
    assert tok.merges == {(120, 121): 256}
    assert len(tok.vocab) == 257
    assert tok.vocab[256] == b"xy"
    assert tok.encode("abab") == list(b"abab")


def test_realistic_corpus_compression_and_oracle(impl):
    corpus = (
        "Tokenization is at the heart of much weirdness of LLMs. "
        "Byte Pair Encoding repeatedly merges the most common pair of bytes. "
        "The most common pairs in English text are pairs of letters and spaces. "
        "Tokenization and Byte Pair Encoding make sequences shorter for transformers."
    )
    tok = impl.BPETokenizer()
    tok.train(corpus, vocab_size=296)

    want_merges, want_vocab = _oracle_train(corpus, 296)
    assert tok.merges == want_merges
    assert tok.vocab == want_vocab

    encoded = tok.encode(corpus)
    assert encoded == _oracle_encode(corpus, want_merges)
    assert tok.decode(encoded) == corpus
    assert len(encoded) < len(corpus.encode("utf-8")) * 0.7

    unseen = "Transformers love short sequences of subword tokens!"
    assert tok.encode(unseen) == _oracle_encode(unseen, want_merges)
    assert tok.decode(tok.encode(unseen)) == unseen


@pytest.mark.parametrize("seed", [0, 1, 7, 42, 1337])
def test_fuzz_matches_oracle(impl, seed):
    rng = random.Random(seed)
    alphabet = ["a", "b", "c", " ", "ab", "ba", "б", "λ", "👋"]
    for _ in range(10):
        corpus = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 40)))
        vocab_size = 256 + rng.randint(0, 20)
        query = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 25)))

        tok = impl.BPETokenizer()
        tok.train(corpus, vocab_size)

        want_merges, want_vocab = _oracle_train(corpus, vocab_size)
        assert tok.merges == want_merges
        assert tok.vocab == want_vocab

        got_ids = tok.encode(query)
        want_ids = _oracle_encode(query, want_merges)
        assert got_ids == want_ids
        assert tok.decode(got_ids) == _oracle_decode(want_ids, want_vocab) == query


def test_no_banned_constructs(impl_source, banned):
    assert_clean(impl_source, banned)
