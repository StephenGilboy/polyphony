---
group: "2026-12-12 Grants page (FER-0005)"
---

### D-328 Staging's claims pair is derived from the state passphrase and rewritten on every staging deploy [PROPOSED 2026-12-12; written by TON-0005; applies D-46, D-47, D-170]
- **Staging.** The deploy derives the claims key pair from staging's state passphrase (a labelled key derivation, as D-170 does for staging's TOTP) and, on every staging run, writes the private half to the signer (Cadence) and the public set to every verifier in that run's deploy set. Held Workers aren't counted. Every run writes the same values, so a run that stops halfway is put right by the next one. The deploy prints key ids only.
- **Production.** Unchanged: the pair is generated once, and a verifier added after it exists waits for OPS-0001's rotation (FU-280). Production's pair is first made at CAD-0005 with every verifier present.
- Rotating staging's state passphrase (OPS-0009) rotates staging's claims pair on the next deploy.
*Why:* Worker secrets can't be read back, so a Motif added after the pair exists can't be given its public half; a derived pair can be given to it at any time, and staging holds no long-lived claims, so rewriting it costs only seconds of refused calls during a deploy.
*Alternatives considered:* rotating a random pair when a verifier lacks its half (fires on every run if a held Worker has a row, and a run that stops after the Motifs leaves Cadence on the old key with nothing to notice it); a readable public-half variable (fixes the late verifier, not the halfway run, and is one more value to keep in step with a secret); waiting for FU-280 (blocks TON-0005).
