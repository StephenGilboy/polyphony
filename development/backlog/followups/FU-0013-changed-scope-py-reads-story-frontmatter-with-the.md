---
id: FU-013
picked_up_by: "PLAT-0004"
status: "closed: PLAT-0004 (PR #17)"
---

`changed-scope.py` reads story frontmatter with the backlog lint's reader and matches `paths:` with its glob matcher (import them from `development/scripts/backlog-lint.py`), so scope and the overlap check can't disagree.
