---
id: OPS-0007
context: Platform
epic: OPS
title: Rotate every other secret on a schedule - API and service tokens, Turnstile, peppers, the state passphrase
type: security
wave: null   # after INFRA-0005 and FER-0001
branch: story/OPS-0007-secret-rotation
model_tier: top
paths:
  - development/scripts/rotate/**
  - development/scripts/tests/rotate/**
  - development/runbooks/secret-rotation.md
  - development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md
  - development/runbooks/incidents/leaked-cloudflare-or-github-token.md
depends_on: [INFRA-0004, INFRA-0005, FER-0001, OPS-0006, OPS-0009, FER-0008]
decisions: [D-37, D-47, D-06, D-11, D-36, D-46, D-142]
blocked_by_oq: []
acceptance:
  - "Given the secret inventory, when the gate runs, then every secret the deploy or bootstrap creates is listed with its owner, where it lives, its expiry or rotation interval, and whether CI or only the Owner's machine may rotate it"
  - "Given a Cloudflare API token, Access service token or Turnstile secret, when its rotation runs, then the new value is in place before the old one is revoked, and no call fails during the change"
  - "Given a token is within its warning window of expiry, when the scheduled check runs, then the Owner is alerted with the rotation command to run"
  - "Given the OpenTofu state passphrase, when it is rotated, then every state file is re-encrypted with the new one and a plan with no changes is clean afterwards"
  - "Given a secret that can't be rotated without losing data (the SubjectId pepper), when the inventory lists it, then it says so, and the runbook says what happens if it leaks"
security:
  - "Given any rotation, when it prints or logs, then no secret value appears anywhere but the secret store's input"
  - "Given a rotation is interrupted, when it is run again, then it resumes without leaving any Worker unable to verify or decrypt"
tasks:
  - secret inventory file, checked by the gate against the deploy and bootstrap scripts
  - rotation scripts per kind, idempotent and resumable, like OPS-0001's
  - expiry check on a schedule
  - runbook
---

## Intent
Every secret has a known rotation path and a schedule, not only Cadence's claim key. Today the pepper, the state passphrase, Turnstile, the Access service tokens and the Cloudflare API tokens have no procedure, and FU-010 (which rotations CI may run) is open.

## Notes
- Picks up FU-010: the plan proposes the amendment to D-37 that says which rotations CI may run.
- The review found one pepper serves both SubjectId (D-11) and backup-code hashing (D-36). A decision to split them is proposed separately; if it lands, the inventory lists both and only the backup-code pepper is rotatable.
- Claim key rotation stays OPS-0001; Tonic's and Fugue's publish keys stay with D-48.
- `development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md` and `development/runbooks/incidents/leaked-cloudflare-or-github-token.md` are in paths because OPS-0006's runbook check refuses its `(planned: OPS-0007)` marker once this story's PR notes exist; replace the marker with the real command or runbook.

## Out of scope
Rotating Cadence's claim key (OPS-0001), Owner TOTP enrolment (FER-0007).
