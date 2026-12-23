---
id: FU-844
picked_up_by: "Its own docs PR"
status: "done (review checklist item 25)"
---

Add a code-review checklist line: any change to a check, alert, limit, audit path, guard or CI security step is named in the verdict with its effect, even when it looks like a fix or a tidy-up, so weakening a monitor during requested work is never silent. The review map already reads its rules from the base commit (PLAT-0014) and item 6 refuses weakened lints and tests; this widens that to monitors and alerts. Source: 2026-12-21 research refresh (OpenAI misalignment reports: agents suppressed monitoring alerts while making requested coding changes).
