---
id: FU-776
picked_up_by: "ANT-0008"
status: "open"
release: ANT-0008
---

Dec 19 architecture review: Antiphon's go-live config is incomplete beyond what ANT-0008 names. `motif-antiphon/wrangler.jsonc` sets `CADENCE_ISSUER` for staging only, `deploy/secrets.json` has no `CADENCE_VERIFYING_KEYS` row for Antiphon, and adding a Motif verifier after the claims pair exists needs a rotation step (FU-383, FU-280). Before ANT-0008's production approval: production `CADENCE_ISSUER`, the verifying-keys row, and the rotation step written into the deploy or its runbook.
