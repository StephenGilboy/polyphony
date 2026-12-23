---
id: FU-940
picked_up_by: "Platform backlog"
status: "open"
---

FU-500's code review: nothing fails when a new workerd test project lacks the 20 s `testTimeout`. With it removed from both Echo and the Motif template, every check still passes. That is how antiphon, repertoire, overture and the backup package missed it after FU-454. Add a small test that reads the resolved settings of every `vitest.config.ts` under `edge/` and in the Motif template, and fails when a `cloudflareTest` project's `testTimeout` is still Vitest's default. Projects with no workerd (a11y-testkit, logging, site-shell, Tonic's node project) may keep the default: they pay no cold start.
