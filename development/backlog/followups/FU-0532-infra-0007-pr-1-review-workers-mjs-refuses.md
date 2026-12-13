---
id: FU-532
picked_up_by: "INFRA-0007 PR 4 (done: the guard refuses every wrangler command for a `NEVER_PRODUCTION` Worker with `--env production`)"
status: "done"
---

INFRA-0007 PR 1 review: `workers.mjs` refuses production for a `NEVER_PRODUCTION` Worker, but running `development/scripts/environments/guard.mjs deploy --env production` directly would still create it on production with no routes. Add the same refusal in the guard.
