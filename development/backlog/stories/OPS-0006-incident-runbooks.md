---
id: OPS-0006
context: Platform
epic: OPS
title: Incident runbooks - what to do when something leaks, floods or costs too much
status: done
type: platform
wave: null   # after INFRA-0002, INFRA-0005 and PLAT-0007
branch: story/OPS-0006-incident-runbooks
model_tier: mid
paths:
  - development/runbooks/incidents/**
  - development/runbooks/README.md
  - development/scripts/runbook-check.py
  - development/scripts/tests/runbook-check/**
  - development/scripts/check.sh
  - SECURITY.md
  - requirements/decisions.md
  - development/backlog/stories/FER-0009-panic-lockdown.md
  - development/backlog/stories/OPS-0001-claim-key-rotation.md
  - development/backlog/stories/OPS-0004-observability-and-alerts.md
  - development/backlog/stories/OPS-0005-backups-and-restore.md
  - development/backlog/stories/OPS-0007-secret-rotation.md
  - development/backlog/stories/OPS-0008-one-spend-ceiling.md
  - development/backlog/stories/CAD-0008-motif-status-and-owner-switches.md
  - development/backlog/readiness.md
  - development/backlog/followups.md
depends_on: [INFRA-0002, INFRA-0005, PLAT-0007]
decisions: [D-37, D-47, D-40, D-20, D-42, D-185, D-190]
blocked_by_oq: []
acceptance:
  - "Given the incident list, when the gate runs, then each incident kind has a runbook with the same headings: how you notice, first five minutes, contain, recover, tell people, follow up"
  - "Given a runbook names a command or script, when the gate runs, then that command exists in the repo or the runbook marks it as planned with the story id that builds it"
  - "Given a planned command's story merges, when the gate runs, then the runbook's planned marker is refused, so it must be updated in that story"
  - "Given a planned marker, when the gate runs, then it is refused if the named story doesn't exist, doesn't list the page in its paths, or the marked command already exists"
  - "Given a security report through SECURITY.md, when the Owner follows the disclosure runbook, then it gives the acknowledge, fix, advisory and credit steps with the target times SECURITY.md states (acknowledge, first assessment, and the fix goal D-190 sets), and the gate checks the runbook and SECURITY.md agree"
security:
  - "Given a runbook, when it is read publicly, then it holds no secret, token, account id, email address or limit number"
  - "Given a runbook step that changes Cloudflare or GitHub, when the gate runs, then the nearest non-blank line before it in the same section, outside any code block, starts with Owner:, so no agent follows it"
  - "Given a runbook names a command, when the gate runs, then the command is one the repo has or pins, so no personal tool is named"
tasks:
  - "incident list - leaked Cloudflare or GitHub token, leaked Grant or Owner token, compromised claim or publish key, OpenTofu state passphrase lost or leaked, staging found reachable without Access, spam or flood on Antiphon or Fugue, chat or model cost spike, vulnerable dependency advisory, Owner inbox or authenticator compromised, a security report, personal data exposed (and a leaked pepper once D-142 is decided, FU-312)"
  - one runbook per incident, written for what exists now; later stories fill in their commands (Lockdown, rotations)
  - runbook check in the gate
  - "SECURITY.md states the fix goal (D-190) and the runbook check compares the disclosure page with it"
---

## Intent
When something goes wrong, the Owner (or an agent helping him) follows a short, tested page instead of improvising. Today `development/runbooks/` doesn't exist, and only claim key rotation and Lockdown are planned.

## Notes
- Runbooks for things not built yet name the story that builds them, and the check forces that story to finish the runbook (so later stories own their part without a separate follow-up).
- Lockdown (FER-0009), claim key rotation (OPS-0001), other rotations (OPS-0007), restores (OPS-0005) and alerts (OPS-0004) each add their own runbook; this story writes the index and the incident pages that link to them.
- `development/runbooks/` paths that other stories already name (bootstrap.md, deploy.md, staging-access.md, key-rotation.md, lockdown.md, ...) stay theirs.
- The story files in `paths:` get only `depends_on: OPS-0006`, the incident page(s) each will finish, and one Notes line saying why (approved plan, step 4).

## Out of scope
Building the commands themselves.
