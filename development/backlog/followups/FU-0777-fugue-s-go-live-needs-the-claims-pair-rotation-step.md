---
id: FU-777
picked_up_by: "FUG-0011"
status: "done (FUG-0011: D-388's seed with `--rotate claims`, `CADENCE_ISSUER` per environment and the `CADENCE_VERIFYING_KEYS` row)"
release: FUG-0011
---

Dec 19 architecture review: FU-360 lists Fugue's issuer and keys, but `motif-fugue/wrangler.jsonc` has no `CADENCE_ISSUER` in any environment (so `buildConfig` refuses every call), and no go-live item names the claims-pair rotation a new Motif verifier needs (FU-383, FU-280). Before FUG-0011's production approval: `CADENCE_ISSUER` per environment, the `CADENCE_VERIFYING_KEYS` row, and the rotation step.
