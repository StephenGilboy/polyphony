---
id: OPS-0009
context: Platform
epic: OPS
title: Rotate staging's state passphrase and read-only state credential, so the Owner holds working ones
type: security
wave: 9
branch: story/OPS-0009-staging-state-rotation
model_tier: top
paths:
  - .github/workflows/state-rotate.yml
  - development/scripts/infra/state-rotate.sh
  - development/scripts/infra/lib/state-rotate.mjs
  - development/scripts/infra/lib/tofu-env.sh
  - development/scripts/tests/infra/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/repo-settings/settings.json
  - development/runbooks/secret-rotation.md
  - development/runbooks/bootstrap.md
  - development/runbooks/staging-access.md
  - development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md
  - development/threat-model.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/stories/OPS-0009-staging-state-rotation.md
  - development/backlog/plans/OPS-0009.md
  - development/backlog/pr-notes/OPS-0009.md
  - development/backlog/readiness.md
depends_on: [INFRA-0004, INFRA-0005, INFRA-0008, OPS-0006, PLAT-0010, PLAT-0012]
decisions: [D-47, D-170, D-172]
blocked_by_oq: []
acceptance:
  - "Given the Owner runs the bootstrap with --rotate staging-state, when it finishes, then staging's state is encrypted only with a new passphrase, every environment that reads staging's state holds the new passphrase, and the old passphrase can't read it"
  - "Given the same run, when it finishes, then staging's read-only state credential is a new R2 token in staging-live and drift, the old one is revoked, and the new passphrase and credential were shown once, for the Owner's password store"
  - "Given the rotated passphrase, when the Owner runs access-token.sh agent or owner with it and the new read-only credential, then the pair prints"
  - "Given the re-encryption, when it runs, then it reads with the old passphrase and writes with the new one in one CI job, and a plan with the new passphrase alone shows no changes"
  - "Given staging's derived TOTP secret and backup codes (D-170), when the passphrase rotates, then the old derived Worker secrets are removed and the next staging deploy puts the newly derived ones, and the live checks pass"
  - "Given a rotation interrupted at any step, when the bootstrap runs again with the same flag, then it resumes from where it stopped, asking for the new passphrase from the Owner's password store if it has to, and never leaves state that no secret in GitHub can read"
security:
  - "Given the rotation job's logs, when it runs, then neither passphrase nor any R2 secret appears in them (masked, never echoed)"
  - "Given CI, when the rotation job runs, then it writes no GitHub secret: only the Owner's bootstrap writes secrets (INFRA-0004's security line 4)"
  - "Given the old read-only credential and old passphrase (shown outside the password store on Dec 7), when the rotation has finished, then together they read nothing"
tasks:
  - Plan (reviewed) first.
  - PR 1, re-encryption job (staging only), D-317.
  - PR 2, the bootstrap's --rotate staging-state, runbooks.
---

## Intent
Stephen doesn't hold staging's state passphrase or read-only state credential, so he can't run `access-token.sh agent` or `owner` (INFRA-0008), and agents can't reach staging for end-to-end Echo. CI still holds them, but the bootstrap won't show or rotate them (FU-272), and the full rotation story (OPS-0007) is only planned. This story pulls OPS-0007's staging state-passphrase part forward. One Owner command rotates staging's passphrase and read-only credential, re-encrypts staging's state in CI, and shows the new pair once. That also closes the Dec 7 exposure that FU-272 accepted as a risk, for staging.

## Notes
- OpenTofu reads with a `fallback` method and writes with the primary. `TF_ENCRYPTION` merges with the root's `encryption` block, so the job needs no change to `backend.tf` (the infra gate keeps it identical across roots). Checked locally with OpenTofu 1.13.11 on Dec 11: pbkdf2 metadata is keyed by the key provider's name, so a one-step fallback under a new name fails ("no decryption key available"). Two rewrites in one job work: first write under a temporary provider with the new passphrase, reading with `state` and the old one; then write under `state` with the new passphrase, reading with the temporary one.
- Worker secrets already present are never put again (generated.mjs). So the derived TOTP and backup-code secrets must be deleted for the next deploy to put new ones.
- Production and shared roots are OPS-0007's; so are the other secret kinds.

## Out of scope
Production's and the shared root's passphrases, read-write state credentials, API tokens, the secret inventory and schedule (all OPS-0007).
