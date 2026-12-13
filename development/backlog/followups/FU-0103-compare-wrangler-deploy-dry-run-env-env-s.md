---
id: FU-103
picked_up_by: "CAD-0002 (the first Worker with bindings)"
status: "closed: CAD-0002 (PR #74): `edge/workers/cadence/test/node/deploy.test.ts` runs the guard's generated staging and production configs through `wrangler deploy --dry-run` and checks the bindings wrangler reports equal the checker's (`MOTIF_ECHO` and the vars), and `bundle.test.ts` reads names, routes and services with `unstable_readConfig`"
---

Compare `wrangler deploy --dry-run --env <env>`'s resolved name, routes and bindings with the checker's view for each Worker, so our reading of Wrangler's inheritance rules is checked against Wrangler itself.
