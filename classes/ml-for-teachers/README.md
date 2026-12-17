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

Lesson 9 was a notebook-only lecture whose title promised an MLP, but the
notebook it linked to covered bigrams only. The copy here merges the two
sources into Part 1 (bigrams) and Part 2 (MLP, Bengio et al. 2003). The other
edits:

- the header names the course;
- the recap follows this course's lecture 8 (RNNs), not the club's PyTorch
  lesson;
- a short PyTorch cell stands in for that missing lesson;
- the bulk loss printing is throttled;
- the exercises are new.

A Colab notebook opened from GitHub sees no neighbouring files. So:

- `names.txt` (32,033 names, from Karpathy's makemore) sits next to the
  notebook and is used when it is there. Otherwise it is downloaded from the
  `raw.githubusercontent.com` copy on `master`.
- The figure in `images/` is referenced by its raw URL too.

The notebook is committed **with outputs**, run top to bottom in a clean kernel.
After editing it, run it again the same way: stale outputs under changed code
are easy to miss.
