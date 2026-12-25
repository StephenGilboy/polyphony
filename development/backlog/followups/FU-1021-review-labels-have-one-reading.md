---
id: FU-1021
picked_up_by: "A merge script fix (PLAT), after FU-817"
status: "open"
---

The merge script's rules don't all read a review round's label the same way (found in FU-1018's review, 2026-12-25). Give every rule one reading. Labels in real notes vary, so replay the merged PRs and the history of the notes through the old and new script before changing it. The builder's private notes have the cases.
