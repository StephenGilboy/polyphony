---
id: FU-818
picked_up_by: "REP-0011"
status: "open"
---

REP-0003 (plan drift 3 and Risks, 2026-12-20): `search_scope` sends a Visitor with Groups to the whole full-text table (`lesson_search`) with `public` plus its `group:`/`person:` Audiences. The Audience filter runs before `LIMIT`, so hidden Lessons never take a slot or show, but bm25 reads whole-table statistics, so hidden rows (other Groups', the Owner's) can still shift the order of that Visitor's page. The chat and Group-less Visitors read `lesson_search_public` and aren't affected; the Worker passes no Groups until REP-0011.

REP-0011 picks one: a ranking that holds nothing outside the Viewer's Audiences (a per-Viewer table or a rank computed from visible rows only), or a recorded accepted risk with its threat-model row, and a test either way (a Grouped Visitor's page with and without hidden matches).
