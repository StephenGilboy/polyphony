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
  - development/scripts/deploy/**
  - development/scripts/bootstrap/**
  - development/scripts/lockdown/**
  - development/scripts/repo-settings/**
  - development/scripts/environments/**
  - development/scripts/tests/**
  - .github/workflows/deploy.yml
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/runbooks/lockdown.md
  - development/runbooks/secret-rotation.md
  - development/runbooks/incidents/compromised-claim-or-publish-key.md
  - development/self-hosting.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [CAD-0002, OPS-0006, FER-0009]
decisions: [D-37, D-04, D-25, D-06, D-20, D-35, D-47, D-328, D-332, D-373, D-388, D-430]
blocked_by_oq: []
acceptance:
  - "Given a running system, when the run after a rotation deploys, stopped at any point or not, then every Motif accepts the key Cadence signs with, and no call fails because of the change"
  - "Given the new key is live, when the next run deploys, then no Motif accepts the old key"
  - "Given a rotation, when its run finishes, then the run's log names the old and new key ids"
  - "Given staging, when its claims key is rotated, then the same command and the same deploy code do it"
  - "Given a Lockdown, when it is cleared from the terminal before both seeds were replaced and deployed, then the Owner is warned first"
security:
  - "Given the command or the deploy runs, when it prints or logs, then no seed or private key material appears anywhere but GitHub's and Cloudflare's secret inputs"
  - "Given claims signed with the old key after its removal, when a Motif receives them, then they are rejected as an unknown key"
  - "Given the command or the run is stopped anywhere, when it is started again, then no Motif is left refusing what Cadence signs"
  - "Given the command runs in CI or without a terminal, when it starts, then it stops before changing anything"
  - "Given a rotation with --leaked, when the first Motif is deployed, then it refuses claims signed with the old key"
  - "Given an ordinary run, when it ends, then no Motif accepts the idle slot's key"
  - "Given a deploy job that began before a rotation's last write, when the command runs again, then that job doesn't count as having used the new key"
tasks:
  - "PR 1: two slots in both environments, the deploy's rule and its wait, staging off its passphrase"
  - "PR 2: the command, --leaked, the Lockdown reminder and the runbook, then one rehearsal on staging"
---

## Intent
Routine and emergency key rotation is one command, with no downtime and nothing secret on screen.

## Notes
- The build follows `development/backlog/plans/OPS-0001.md`. It gives way to OPS-0007's PRs 1 to 3, which have a date; that is a note and not a dependency, because OPS-0007 as a whole ends later.
- PR 1 needs a bootstrap run from its branch before it merges, and changes staging's key. Neither that merge nor the command falls between the merge of CTR-0011's PR 3 or PR 4 and that PR's production run.
- `development/runbooks/incidents/compromised-claim-or-publish-key.md` is in paths because OPS-0006's runbook check refuses its `(planned: OPS-0001)` marker once this story's PR notes exist; replace the marker with the real command or runbook. FER-0009 also finishes that page, and this story's runbook covers the after-Lockdown rotation, so it comes after FER-0009.
