---
id: FU-1073
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Production run 52356362169 (2026-12-28) deployed all seven Workers and then ended red. `production.draft-link` and `production.page-heads` read the pages of Overture's version before the deploy, because Cloudflare still served it for some seconds after `wrangler deploy` returned. Minutes later both pages were right. Make a release wait for that, for a bounded time, and say so. A page that stays wrong must still fail the run.
