---
id: FU-1021
picked_up_by: "A merge script fix (PLAT), after FU-817"
status: "open"
---

The merge script reads a review round's label in two ways: the rules about the order of rounds use its text, and the rules about landed PRs use the PRs it names (found in FU-1018's review, 2026-12-25). Give every rule one reading. Real notes hold labels with extra words (`PR 3 addendum`, `PR 1, main merge`), so replay the merged PRs and the history of the notes through the old and new script before changing it.
