---
id: FU-751
picked_up_by: "PLAT-0021 PR 3"
status: "done: already the case, checked in PR 3"
---

The release dry run's `wrangler deploy --dry-run` and `secret list` get `childEnv(process.env)`, which in `production-plan` includes the state passphrase and R2 read keys (as `production`'s deploy does today). Pass only the read-only token and account id. Plan review round 3 of PLAT-0021, non-blocking.

Checked while building PR 3: the dry run's wrangler calls go through the guard with `guardEnv()`, which drops every `TF_*`, `AWS_*`, `SHARED_*`, `STAGING_*`, `PRODUCTION_*` and `GH_SETTINGS*` name and the held-back secrets; and before the approval the dry run runs under `rootEnv("production-plan", "production")`, so `CLOUDFLARE_API_TOKEN` is the read-only token and no job secret is passed on. Wrangler there gets the read-only token, the account id and the variables. Nothing left to do.
