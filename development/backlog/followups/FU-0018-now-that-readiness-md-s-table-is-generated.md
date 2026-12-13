---
id: FU-018
picked_up_by: "PLAT-0004"
status: "closed: PLAT-0004 (PR #17)"
---

Now that `readiness.md`'s table is generated from every story's `wave` and `depends_on`, two stories in flight that each change those fields will both regenerate the table and conflict there; the second to merge rebases and reruns `--write`. PLAT-0004's scope check must allow `development/backlog/readiness.md` for a story that changes its own `wave` or `depends_on` (or any story file), without that story listing it in `paths:`.
