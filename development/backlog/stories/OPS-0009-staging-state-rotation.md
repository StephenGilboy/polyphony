---
id: OPS-0009
context: Platform
epic: OPS
title: Rotate staging's state passphrase and read-only state credential, so the Owner holds working ones
status: done
type: security
wave: 9
branch: story/OPS-0009-staging-state-rotation
model_tier: top
paths:
  - .github/workflows/state-rotate.yml
  - development/scripts/deploy/state-rotate.sh
  - development/scripts/deploy/lib/state-rotate.mjs
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/tests/deploy/**
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/infra/lib/state-bootstrap.mjs
  - infra/roots/staging/terraform.tfvars
  - development/scripts/tests/infra/unit/state-bootstrap.test.mjs
  - development/runbooks/secret-rotation.md
  - development/runbooks/bootstrap.md
  - development/runbooks/staging-access.md
  - development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md
  - development/runbooks/incidents/leaked-cloudflare-or-github-token.md
  - development/runbooks/README.md
  - development/threat-model.md
  - development/self-hosting.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/stories/OPS-0009-staging-state-rotation.md
  - development/backlog/plans/OPS-0009.md
  - development/backlog/pr-notes/OPS-0009.md
  - development/backlog/readiness.md
depends_on: [INFRA-0004, INFRA-0005, INFRA-0008, OPS-0006, PLAT-0010, PLAT-0012]
decisions: [D-47, D-126, D-150, D-170, D-172, D-250, D-317]
blocked_by_oq: []
acceptance:
  - "Given the Owner runs the bootstrap with --rotate staging-state, when it finishes, then staging's state is encrypted only with a new passphrase, every environment that reads staging's state holds the new passphrase, and the old passphrase can't read it"
  - "Given the same run, when it finishes, then staging's read-only state credential is rolled (the same key id, a new secret; the old value stops working) and written to staging-live and drift, and the new passphrase and credential were shown once, for the Owner's password store"
  - "Given the rotated passphrase, when the Owner runs access-token.sh agent or owner with it and the new read-only credential, then the pair prints"
  - "Given the re-encryption, when it runs, then it reads with the old passphrase and writes with the new one in one CI job, and a plan with the new passphrase alone shows no changes"
  - "Given a derived-* row in the deploy's secrets manifest, when the rotation job runs, then it refuses before changing anything (no Worker holds a derived secret yet; FU-605)"
  - "Given staging's plan isn't clean under the old passphrase, when the rotation job runs, then it refuses and nothing changes"
  - "Given the Owner didn't store the new passphrase, when they run the bootstrap with --rotate staging-state --abort, then staging's state is re-encrypted back and a fresh rotation can start"
  - "Given a rotation interrupted at any step, when the bootstrap runs again with the same flag, then it resumes from where it stopped, asking for the new passphrase from the Owner's password store if it has to, and never leaves state that no secret in GitHub can read"
security:
  - "Given the rotation job's logs, when it runs, then neither passphrase nor any R2 secret appears in them (masked, never echoed)"
  - "Given CI, when the rotation job runs, then it writes no GitHub secret: only the Owner's bootstrap writes secrets (INFRA-0004's security line 4)"
  - "Given the old read-only credential and old passphrase (shown outside the password store on Dec 7), when the rotation has finished, then together they read nothing"
tasks:
  - Plan (reviewed) first.
  - PR 1, re-encryption job (staging only), its workflow-policy entry, D-317.
  - PR 2, the bootstrap's --rotate staging-state and --abort, runbooks.
  - PR 3 only if the Owner chooses to rotate the Access secrets that the Dec 7 pair could have copied.
---

## Intent
Stephen doesn't hold staging's state passphrase or read-only state credential, so he can't run `access-token.sh agent` or `owner` (INFRA-0008), and agents can't reach staging for end-to-end Echo. CI still holds them, but the bootstrap won't show or rotate them (FU-272), and the full rotation story (OPS-0007) is only planned. This story pulls OPS-0007's staging state-passphrase part forward. One Owner command rotates staging's passphrase and read-only credential, re-encrypts staging's state in CI, and shows the new pair once. From then on, the pair shown on Dec 7 reads nothing. Copies it could already have taken are a separate choice for the Owner (rotate staging's Access secrets, or accept the risk).

## Notes
- OpenTofu reads with a `fallback` method and writes with the primary. `TF_ENCRYPTION` merges with the root's `encryption` block, so the job needs no change to `backend.tf` (the infra gate keeps it identical across roots). Checked locally with OpenTofu 1.13.11 on Dec 11: pbkdf2 metadata is keyed by the key provider's name, so a one-step fallback under a new name fails ("no decryption key available"). Two rewrites in one job work: first write under a temporary provider with the new passphrase, reading with `state` and the old one; then write under `state` with the new passphrase, reading with the temporary one.
- No Worker holds a derived TOTP or backup-code secret yet (secrets.json has no `derived-*` row), and the live checks derive the TOTP themselves. The job refuses once a row appears, until that story makes the rotation overwrite it (FU-605).
- Production and shared roots are OPS-0007's; so are the other secret kinds.

## Out of scope
Production's and the shared root's passphrases, read-write state credentials, API tokens, the secret inventory and schedule (all OPS-0007).
