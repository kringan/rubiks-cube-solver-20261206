# Rubik's cube solver: two-phase search with a counted node budget

An entry for make.fun's [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
bounty. One file, `main.ts`, node built-ins only: it reads `/input/<id>/cube.txt`, a 54-letter
facelet string in Kociemba's order (faces U R F D L B), and writes `/output/<id>/solution.txt`, a
half-turn-metric move string that solves that cube.

## Method

A Kociemba two-phase solver written from scratch:

- **Cubie model.** Corners as a permutation plus an orientation, edges as a permutation plus a
  flip, with the six face turns of the competition's own cube model. The sixteen half turns and
  quarter turns are built from them once at start.
- **Coordinates.** Phase one tracks twist (2187), edge flip (2048) and the four slice edges'
  positions (495); phase two tracks the corner permutation (40320), the eight UD-edge permutation
  (40320) and the four slice edges' permutation (24).
- **Pruning.** Four breadth-first distance tables, built at start in about 0.7 s: twist x slice,
  flip x slice, corner permutation x slice permutation, UD edges x slice permutation.
- **Search.** Phase one walks every depth from the orientation/slice lower bound up to twelve; at
  each phase-one leaf the edges are rebuilt and phase two is searched from its own lower bound
  upwards, each leaf capped so no single leaf can eat the budget. Every solution found tightens the
  bound at once, so later leaves are searched only for shorter answers.
- **Two views.** The cube and its inverse are searched separately and the shorter of the two answers is
  kept; the inverse view explores a different corner of the search tree and often finds a shorter one.
- **Determinism.** The budget is counted in search nodes, never in seconds, and no state depends on
  the clock, the environment or randomness: two runs on the same set write the same bytes. Nothing
  is read except `/input`, and nothing written except `/output`.

## Result on the practice set

| program | score (0 to 1,000,000) |
| --- | --- |
| house baseline, two-phase 1.0.0, at its first answer of at most 22 moves | 585,405 |
| this solver | **692,437** |

Every one of the ten practice instances is answered and solved (score 692,437, passed). The whole
set runs in about 11 s on one core of an ordinary laptop, well inside the 60 s wall the grader gives.

## Run it locally

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
```

In the grader the same program runs as `node /bot/main.ts` on Node 22, reading `/input` and writing
`/output`.

## Licence

MIT, see `LICENSE`.
