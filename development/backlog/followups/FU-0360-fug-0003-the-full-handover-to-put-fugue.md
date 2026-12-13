---
id: FU-360
picked_up_by: "FUG-0011"
status: "open: FER-0004 (PR #85) fills a D1/KV id placeholder from the environment's storage output by storage key (`{{fugue-d1-id-<env>}}` included; rule `id-placeholder`); staging's ids reach the guard now, production's with FU-476; the rest remains FUG-0011's"
---

FUG-0003: the full handover to put Fugue on staging and production. FUG-0011's `paths:` must grow to cover each item: provision `polyphony-fugue-<env>` D1 and R2 through OpenTofu (`infra/**`); fill `{{fugue-d1-id-staging}}` and `{{fugue-d1-id-production}}` at deploy with guard code in `development/scripts/environments/**` (from OpenTofu outputs, as `{{host}}` and `{{zone}}` are filled); add a `wrangler d1 migrations apply` step for `DB` before the Worker deploy in `development/scripts/deploy/**`, with tests in `development/scripts/tests/deploy/**`; take `motif-fugue` off `development/scripts/deploy/held.json` and update `development/runbooks/deploy.md`; add `development/scripts/deploy/secrets.json` rows for `FUGUE_DUPLICATE_KEY_SECRET` (random32) and `FUGUE_CURSOR_KEYS`, and deliver `FUGUE_CONFIG` and `FUGUE_INDEX_VERIFYING_KEYS` per environment, or a deployed Fugue refuses every call; the Cadence issuer and keys, and Cadence's binding to Fugue.
