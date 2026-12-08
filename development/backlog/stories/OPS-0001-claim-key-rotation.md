---
id: OPS-0001
context: Platform
epic: OPS
title: Rotate Cadence's claim signing key without dropping calls
type: security
wave: null   # after CAD-0002 and FER-0009
branch: story/OPS-0001-key-rotation
model_tier: top
paths:
  - development/scripts/rotate-claim-keys.sh
  - development/scripts/tests/rotate-claim-keys/**
  - development/runbooks/key-rotation.md
  - development/runbooks/incidents/compromised-claim-or-publish-key.md
depends_on: [CAD-0002, OPS-0006, FER-0009]
decisions: [D-37, D-04, D-25, D-06, D-20, D-35]
blocked_by_oq: []
acceptance:
  - "Given a running system, when the rotation script runs, then every Motif accepts the new key before Cadence signs with it, and no call fails during the rotation"
  - "Given the new key is live, when the claim lifetime has passed, then the old public key is removed from every Motif"
  - "Given a rotation, when it finishes, then the Audit log and the script output record the old and new key ids"
security:
  - "Given the script runs, when it prints or logs, then no private key material appears anywhere but the wrangler secret input"
  - "Given claims signed with the old key after its removal, when a Motif receives them, then they are rejected as an unknown key"
  - "Given the script is interrupted between steps, when it is run again, then it resumes from the last finished step without leaving a Motif unable to verify current claims"
  - "Given the script is run anywhere but a machine with Stephen's wrangler login, when it starts, then it stops before changing anything"
tasks:
  - script with named, resumable steps (set -euo pipefail, idempotent)
  - shell tests against a fake wrangler
  - runbook, including the 90-day reminder and the after-Lockdown rotation
---

## Intent
Routine and emergency key rotation is one command, with no downtime and nothing secret on screen.

## Notes
- `development/runbooks/incidents/compromised-claim-or-publish-key.md` is in paths because OPS-0006's runbook check refuses its `(planned: OPS-0001)` marker once this story's PR notes exist; replace the marker with the real command or runbook. FER-0009 also finishes that page, and this story's runbook covers the after-Lockdown rotation, so it comes after FER-0009.
