---
id: OPS-0006
context: Platform
epic: OPS
title: Incident runbooks - what to do when something leaks, floods or costs too much
type: platform
wave: null   # after INFRA-0002
branch: story/OPS-0006-incident-runbooks
model_tier: mid
paths:
  - development/runbooks/incidents/**
  - development/runbooks/README.md
  - development/scripts/runbook-check.py
  - development/scripts/tests/runbook-check/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
depends_on: [INFRA-0002]
decisions: [D-37, D-47, D-40, D-20, D-42]
blocked_by_oq: []
acceptance:
  - "Given the incident list, when the gate runs, then each incident kind has a runbook with the same headings: how you notice, first five minutes, contain, recover, tell people, follow up"
  - "Given a runbook names a command or script, when the gate runs, then that command exists in the repo or the runbook marks it as planned with the story id that builds it"
  - "Given a planned command's story merges, when the gate runs, then the runbook's planned marker is refused, so it must be updated in that story"
  - "Given a security report through SECURITY.md, when the Owner follows the disclosure runbook, then it gives the acknowledge, fix, advisory and credit steps with their target times"
security:
  - "Given a runbook, when it is read publicly, then it holds no secret, token, account id, email address or limit number"
tasks:
  - "incident list - leaked Cloudflare or GitHub token, leaked Grant or Owner token, compromised claim or publish key, OpenTofu state passphrase lost or leaked, staging found reachable without Access, spam or flood on Antiphon or Fugue, chat or model cost spike, vulnerable dependency advisory, Owner inbox or authenticator compromised, a security report"
  - one runbook per incident, written for what exists now; later stories fill in their commands (Lockdown, rotations)
  - runbook check in the gate
---

## Intent
When something goes wrong, the Owner (or an agent helping him) follows a short, tested page instead of improvising. Today `development/runbooks/` doesn't exist, and only claim key rotation and Lockdown are planned.

## Notes
- Runbooks for things not built yet name the story that builds them, and the check forces that story to finish the runbook (so later stories own their part without a separate follow-up).
- Lockdown (FER-0009), claim key rotation (OPS-0001), other rotations (OPS-0007), restores (OPS-0005) and alerts (OPS-0004) each add their own runbook; this story writes the index and the incident pages that link to them.
- `development/runbooks/` paths that other stories already name (bootstrap.md, staging-access.md, key-rotation.md) stay theirs.

## Out of scope
Building the commands themselves.
