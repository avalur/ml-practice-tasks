# ML for Teachers — files for a Studio course

**ML for Teachers** is a Studio course: its lessons, slides and homework live
in Postgres and are edited on the site in `/studio`. (Its slug is left out on
purpose — the course is unlisted, and this repository is public.)
There is no `class.json` here, and this folder is not listed in
`classes/manifest.json`, so `export_decks.py` and `db:sync-classes` never read
it.

What lives here is material a lesson links to that cannot be a Studio deck.
For now that means the Jupyter notebooks, which students open in Colab straight
from this repository:

```
https://colab.research.google.com/github/avalur/ml-practice-tasks/blob/master/classes/ml-for-teachers/notebooks/<file>.ipynb
```

The path is part of a URL students follow, so **renaming or moving a notebook
breaks the lesson's link**. Change the link in Studio in the same step.

## Notebooks

| Lesson | Notebook | Source |
|---|---|---|
| 9 — Language modeling: bigrams and multi layers perceptron | `notebooks/language_modeling_bigrams_mlp.ipynb` | `avalur.github.io`: `ai_club/language_modeling_bigrams.ipynb` + `ml_fundament/language_modeling_MLP.ipynb` |
| 12 — Building GPT from scratch | `notebooks/building_gpt_from_scratch.ipynb` | `avalur.github.io`: `ml_fundament/building_GPT_from_scratch.ipynb` |
| 13 — Tokenization | `notebooks/tokenization.ipynb` | `avalur.github.io`: `ml_fundament/tokenization.ipynb` |

### Notes per notebook

**Lesson 9** (`language_modeling_bigrams_mlp.ipynb`) was a notebook-only lecture
whose title promised an MLP, but the notebook it linked to covered bigrams only.
The copy here merges the two sources into Part 1 (bigrams) and Part 2 (MLP,
Bengio et al. 2003). The other edits:

- the header names the course;
- the recap follows this course's lecture 8 (RNNs), not the club's PyTorch
  lesson;
- a short PyTorch cell stands in for that missing lesson;
- the bulk loss printing is throttled;
- the exercises are new.

**Lesson 12** (`building_gpt_from_scratch.ipynb`) adapts `ml_fundament`'s
character-level GPT walkthrough:

- header and recap match Lecture 11 (Attention & Transformer);
- `transformer_model_architecture.png` is referenced by raw URL instead of a
  broken relative path;
- `input.txt` (*St. Petersburg mathematicians and their discoveries*) sits next
  to the notebook and is downloaded from `raw.githubusercontent.com` on Colab;
- `Head.forward` scales by `k.shape[-1] ** -0.5` (`head_size`) instead of `C ** -0.5`,
  training picks `cuda`/`mps`/`cpu`, loss printing is throttled (`eval_interval = 500`),
  and the `tiktoken` preview installs `tiktoken` when missing.

**Lesson 13** (`tokenization.ipynb`) adapts `ml_fundament`'s tokenization
walkthrough (based on Andrej Karpathy's *Let's build the GPT Tokenizer*):

- header and recap continue from Lecture 12's character-level GPT;
- `images/LLM_tokenizer.png` and `images/GPT2Tokenization.png` use raw GitHub URLs;
- `regex`, `tiktoken` and `sentencepiece` install automatically when missing on Colab;
- GPT-2's `vocab.bpe` and `encoder.json` download idempotently via `urllib`
  instead of `!wget`.

A Colab notebook opened from GitHub sees no neighbouring files. So:

- `names.txt` (32,033 names, from Karpathy's makemore) and `input.txt` sit next
  to the notebooks and are used when present; otherwise they are downloaded from
  the `raw.githubusercontent.com` copy on `master`.
- Figures in `images/` are referenced by their raw URLs too.

The notebooks are committed **with outputs**, run top to bottom in a clean kernel.
After editing one, run it again the same way: stale outputs under changed code
are easy to miss.
