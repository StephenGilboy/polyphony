---
group: "2026-12-12 Owner TOTP (FER-0007)"
---

### D-332 Staging's claims pair is written when a run changes a holder or verifier, and a Worker is tagged only after its secrets [PROPOSED 2026-12-13; written by TON-0005 PR 2; amends D-328]
- **When it is written.** A staging run writes the derived pair to the signer and every verifier in its deploy set unless each of them already carries this commit's tag and holds its secret; otherwise it writes the pair to all of them. A run that changes nothing writes nothing and deploys nothing.
- **Tagging.** A Worker whose secrets are written is deployed untagged first, then tagged with the commit only after the write succeeds. A run that fails between the two leaves the Worker untagged, so a re-run of the same commit writes the pair to all of them again.
- **Logs.** The deploy names the secrets it wrote, never their values (D-328's "key ids only" is read as this).
*Why:* writing the pair on every run (D-328 as written) redeploys Cadence and every Motif on every staging run, even when nothing changed. Skipping on the commit's tag alone could leave the signer and the verifiers on different keys after a failed run.
*Alternatives:* write every run (redeploys everything each time); compare key ids exposed by each Worker (needs a new endpoint on every Worker).
