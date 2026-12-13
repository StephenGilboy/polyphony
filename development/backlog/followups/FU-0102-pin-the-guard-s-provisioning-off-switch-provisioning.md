---
id: FU-102
picked_up_by: "CAD-0002 (with FU-270)"
status: "closed: CAD-0002 (PR #74): the flags are hidden from wrangler 4.171.0's `--help`, so `edge/workers/cadence/test/node/deploy.test.ts` pins them by running the guard's exact argument list (`--no-x-provision --no-x-auto-create`, `--strict`) as a `deploy --dry-run`, with a control showing this wrangler refuses an unknown flag"
---

Pin the guard's provisioning off-switch (`PROVISIONING_OFF` in `development/scripts/environments/lib/guard.mjs`, today `--no-x-provision --no-x-auto-create`) and its per-command flag lists against the installed `wrangler --help`; the suite's fake-`pnpm` scenario records the exact argv, so a change shows.
