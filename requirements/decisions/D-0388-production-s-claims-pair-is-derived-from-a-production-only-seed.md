---
group: "2026-12-20 Fugue on production (FUG-0011)"
---

### D-388 Production's claims pair is derived from a production-only seed [PROPOSED 2026-12-20; written by FUG-0011; amends D-328's Production bullet; D-332 applies to both environments]
- **The seed.** `POLYPHONY_CLAIMS_SEED`: 32 random bytes made by the bootstrap, stored as a secret of the `production` environment only (never `production-plan`, `drift` or `staging`), never shown, kept unless `bootstrap.sh --rotate claims`. `production-plan`'s dry run uses a D-373 stand-in and refuses a real value.
- **The pair.** The deploy derives production's claims pair from the seed under the label `polyphony/production/claims/v1` and writes it to Cadence and every deployed verifier whenever a run changes any of them (D-332). A missing or malformed seed refuses the run before anything deploys. Only key ids appear in output.
- **Cost.** Motif calls landing while the pair is rewritten fail; Grants, MCP sessions, TOTP and chat sessions use other keys. Motifs deploy before Cadence, so a run that stops partway leaves the Motifs on the new key and Cadence on the old until an approved re-run of the same commit, which rewrites every user.
- **Rotation.** `bootstrap.sh --rotate claims`, then an approved production run (after a leak, start one with `workflow_dispatch` on `main`). A lost seed is harmless: the bootstrap makes a new one and the next run rotates.
*Why:* Worker secrets can't be read back, so a generated pair can't reach a Motif added later (FU-383, FU-743); a derived one can. A production-only seed reaches only the `production` job, which already holds the deploy token and the Owner TOTP secret; a forged claim also needs a route to a Motif, and Motifs have none (D-02).
*Alternatives:* derive from production's state passphrase like staging (`production-plan` and `drift`, which need no approval, could then make Owner-level claims, and no rotation before FU-272); build OPS-0001 first (a manual script step for every new Motif); FU-744's readable public set (the long-term fix for late verifiers, larger).
