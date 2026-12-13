---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-231 The bootstrap hands the publish key and KV token to the content source; the private key is never shown [PROPOSED 2026-12-09; written by TON-0003; refines D-48's "human-gated bootstrap step"; follows D-37's and D-206's pattern]
- For each of `staging` and `production`, the bootstrap makes an Ed25519 publish key pair (kid `tonic-<env>-<n>`) and a Workers KV Storage Write token `polyphony-tonic-publish-<env>` with an expiry, and writes them, on stdin, as the content source's environment secrets `TONIC_PUBLISH_PRIVATE_KEY` (the 32-byte seed, base64url: never a JWK, whose JSON would defeat log redaction) and `CLOUDFLARE_KV_TOKEN`.
- It writes the public key set where it is needed: Polyphony's environment variable `TF_VAR_tonic_publish_keys` (the root outputs it for TON-0005's deploy), the content source's own environment (`TONIC_PUBLISH_VERIFYING_KEYS`, with the kid and account id), and staging's set also as the content source's production variable `TONIC_STAGING_VERIFYING_KEYS`.
- It creates the content source's `staging` and `production` environments (main only; production behind Stephen as required reviewer, with prevent self-review on).
- The content source is named only in the bootstrap's local config file (`content_source`), never in this repo. The bootstrap prints key ids only. A re-run keeps what exists; a half-made pair refuses.
- Stephen's human steps are creating the private content source and running the bootstrap.
*Why:* a key that is shown can be copied, pasted wrongly or kept; writing it straight into the place that uses it is what D-37 and D-206 already do.
*Alternative:* the bootstrap prints the private key for Stephen to paste (D-48's wording; rejected for the same reason).
