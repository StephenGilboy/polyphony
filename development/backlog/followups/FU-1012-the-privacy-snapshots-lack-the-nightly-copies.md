---
id: FU-1012
picked_up_by: "FU-1004's fix PR"
status: "done: this PR"
---

OPS-0005 PR 4 (#538) added the nightly copies to the privacy notice: a sentence about Forget me, a section, and a paragraph under "Deleting your data". The page's two committed accessibility snapshots kept the old words, so 6 of Overture's browser checks fail on `main`. It is the same gap as FU-997. FU-1004's test catches it, and would itself fail on `main` until the snapshots are written again, so both are in one PR.
