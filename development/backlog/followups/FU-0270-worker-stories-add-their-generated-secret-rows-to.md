---
id: FU-270
picked_up_by: "Each Worker story; the first is CAD-0002"
status: "open: CAD-0002 (PR #74) added Cadence's and Echo's claims-pair rows (`CADENCE_SIGNING_KEY`, `CADENCE_VERIFYING_KEYS`); the other Worker stories and the Owner sign-in remain"
---

Worker stories add their generated-secret rows to `development/scripts/deploy/secrets.json` (kinds in `deploy/lib/generated.mjs`), and the story that signs the Owner in puts production's `POLYPHONY_OWNER_TOTP_SECRET`/`POLYPHONY_OWNER_BACKUP_CODES` (production environment secrets from the bootstrap) into its Worker. A claim-key verifier added after its pair exists needs the pair rotated (Worker secrets can't be read back). The first Worker also proves the deploy's guard calls end to end with the real `wrangler` (with FU-102). A Worker's first deploy serves for a moment without its generated secrets (deploy, then `secret bulk`, then the tagged redeploy): the first Worker story either makes its code refuse requests while a required secret is missing, or closes the window if the guard gains a secrets file for `versions upload`.
