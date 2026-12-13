---
group: "2026-12-07 Deploy pipeline"
---

### D-170 Staging's TOTP secret and backup codes are derived from staging's state passphrase [PROPOSED 2026-12-07; amends D-47's "staging's TOTP secret is also kept as a staging environment secret"; written by INFRA-0004]
Staging's TOTP secret and backup codes are derived by HKDF-SHA256 from staging's state passphrase under fixed, versioned labels (`polyphony/staging/totp/v1`, `polyphony/staging/backup-codes/v1`). The deploy writes them to Worker secrets. The live checks derive the TOTP secret again, and never the backup codes. No copy is stored. Production's TOTP secret and backup codes are random, made by the bootstrap command and shown once to Stephen.
*Why:* no unapproved job writes GitHub secrets, and there is no second store to protect.
*Cost:* anyone holding staging's passphrase can derive staging's TOTP secret. They can already read staging state, which holds the Access secrets. So the `staging-live` job, whose credentials are read-only toward Cloudflare and state, can still sign in to staging as the Owner with the derived TOTP: it is read-only toward Cloudflare, not toward staging's data. Rotating staging's passphrase rotates the derived values.
*Alternatives:* a GitHub secret written by the staging job (breaks INFRA-0004's security line 4); OpenTofu's `random` provider in staging state (a new provider and edits to `infra/**`); a custom encrypted object (more crypto code, and still a stored copy).
