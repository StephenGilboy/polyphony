---
id: FU-872
picked_up_by: "A later PLAT story or fix(FU-872)"
status: "done: fix(FU-872)"
---

Three ways a Code review APPROVE can still count in `review-and-merge.sh` when it is not a review of this PR's code, found in FU-863's code review (round 2, 2026-12-22, non-blocking). FU-863 closed the accidental one, an APPROVE that a merge of `main` brings in.

1. A verdict copied from `main` by an ordinary commit, on a branch that hasn't merged `main`, passes: the script reads `main`'s notes at the merge base only. Read them at `main`'s tip as well.
2. A second `fix(FU-n)` PR for the same follow-up passes on the first one's APPROVE after it merges `main`: `check_fix_facts` never asks `own_review`. `FIX_ALLOWED` still limits what it can change.
3. Code added after an APPROVE passes when a merge of `main` drops that review from the notes and a later commit puts it back: the later commit then counts as the approving one.

Smaller, in the same code: an HTML comment opener quoted in backticks counts as a real one in `merge_rules.round_list`, so it can hide the `Not checked` heading or drop items after it. Skip inline code.
