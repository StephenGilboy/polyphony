---
id: FU-822
picked_up_by: "A merge script fix (PLAT)"
status: "done: fix(FU-822)"
---

REP-0003 (2026-12-20): landing a stacked chain after its plan PR merged, `review-and-merge.sh` judges a later PR by every commit in `main..head`, including the commits of earlier chain PRs that already landed as squashes (their originals are never on `main`). For #404 it refused `edge/workers/overture/src/domain/legal/facts.ts` as "outside the story's paths": it froze the story at a commit from PR 1/PR 2's history, before PR 3's paperwork commit added that path, so the refusal didn't clear after a fresh catch-up review and #404 had to be merged by hand. Catching up also takes a merge of the parent squash's parent, a `-s ours` merge of the squash, and a merge of main, and any merge that combines a file counts as a code change after the APPROVE, so each PR in the chain needed its own short review round.

Fix candidates: skip (or treat as reviewed) the commits of a merged PR whose final head is in the branch's history, the way the stacked check already finds "a merged PR's final head"; freeze the story at the head's own version when the latest Code review APPROVE is after every code commit; and say in the refusal which commit the story was frozen at.
