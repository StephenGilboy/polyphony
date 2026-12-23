---
group: "2026-12-23 Key and secret rotation (OPS-0001, OPS-0007)"
---

### D-430 The claims pair comes from two seeds, one active, in both environments [PROPOSED 2026-12-23 by OPS-0001; amends the mechanics of D-37, and D-328 and D-388; D-332 and D-373 apply]
- **Two seeds.** Each deployed environment holds two secrets, `POLYPHONY_CLAIMS_SEED` (slot `a`) and `POLYPHONY_CLAIMS_SEED_B` (slot `b`), and a public variable, `POLYPHONY_CLAIMS_ACTIVE`, that names the one Cadence signs with. The bootstrap makes them and never shows them.
- **Changing the key.** `bootstrap.sh --rotate claims` (or `claims-staging`) writes a new seed to the idle slot and then moves the variable. On the next run every Motif accepts both keys, the run waits a minute, and Cadence switches. The run after that leaves the Motifs with the active key only. The command refuses until a deploy that started after the last change has succeeded.
- **After a leak and after every Lockdown:** `--rotate claims --leaked` replaces both seeds. The old key gets no overlap, so calls fail from the first Motif's deploy until Cadence's. `lockdown.sh off` warns when this hasn't been done and deployed.
- **Staging** gets seeds of its own and no longer derives its pair from its state passphrase. Its old label is never used again.
- D-37's 90 days, and its rotation after any Lockdown, stand. The bootstrap and the deploy do the work, not a script that calls `wrangler`.
*Why:* today a rotation refuses every call until Cadence is deployed. GitHub's secrets can't be read back, so the present seed can't be moved to a second name; with two slots nothing has to be. Staging on the same path makes a rehearsal there mean something.
*Cost:* the replaced key stays accepted until the next deploy after the change, usually days on production.
*Alternatives:* one seed with a version number (no use after the seed leaks); a stored public half of the previous key (nothing to start from the first time); a next key that Motifs always accept (every Motif trusts an unused key all year); dropping the old key in the same run (every Motif deployed twice).
