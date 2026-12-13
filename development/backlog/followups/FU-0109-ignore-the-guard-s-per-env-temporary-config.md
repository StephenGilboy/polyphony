---
id: FU-109
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004 ignores `wrangler.deploy.*.json`"
---

Ignore the guard's per-env temporary config (`wrangler.deploy.<env>.json`) in `.gitignore`, so a crash between write and cleanup can't stage it.
