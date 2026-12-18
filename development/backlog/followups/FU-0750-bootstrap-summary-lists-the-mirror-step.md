---
id: FU-750
picked_up_by: "PLAT-0013"
status: open
---

PLAT-0021 (D-373) adds a bootstrap step that mirrors `production`'s variables to `production-plan`, logging each name it sets, overwrites or deletes. When PLAT-0013 builds the bootstrap's end-of-run summary, it should include those lines.
