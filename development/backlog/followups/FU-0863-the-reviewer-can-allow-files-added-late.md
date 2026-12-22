---
id: FU-863
picked_up_by: "Its own fix PR"
status: "done: a Code review APPROVE can name late-added files, and the merge script then accepts them"
---

`review-and-merge.sh` checks a story PR's files against the story's `paths:` as they stood before the first code commit. A file whose path joined the story later was refused even after a reviewer read and approved it, so the Owner merged the PR by hand. It refused #449, #451, #456 and #458 (2026-12-21 and 22); on #449, #451 and #458 it was the only refusal the replay shows.

The Owner asked for this on 2026-12-22, on the condition that late-added files still need the reviewer's explicit OK.
