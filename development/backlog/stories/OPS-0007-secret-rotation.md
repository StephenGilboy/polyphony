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
  - development/scripts/deploy/**
  - development/scripts/bootstrap/**
  - development/scripts/infra/**
  - development/scripts/environments/**
  - development/scripts/repo-settings/**
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/check.sh
  - development/scripts/runbook-check.py
  - development/scripts/tests/**
  - .github/workflows/expiry.yml
  - .github/workflows/drift.yml
  - .github/workflows/deploy.yml
  - .github/workflows/state-rotate.yml
  - .github/workflows/state-rotate-production.yml
  - infra/modules/access/**
  - development/runbooks/README.md
  - development/runbooks/alerts.md
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/runbooks/secret-rotation.md
  - development/runbooks/staging-access.md
  - development/runbooks/incidents/leaked-pepper.md
  - development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md
  - development/runbooks/incidents/leaked-cloudflare-or-github-token.md
  - development/self-hosting.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [INFRA-0004, INFRA-0005, FER-0001, OPS-0006, OPS-0009, FER-0008]
decisions: [D-37, D-47, D-06, D-11, D-36, D-46, D-142, D-172, D-206, D-363, D-374, D-431]
blocked_by_oq: []
acceptance:
  - "Given the secret inventory, when the gate runs, then every secret the deploy or bootstrap creates is listed with its owner, where it lives, its expiry or rotation interval, and whether CI or only the Owner's machine may rotate it"
  - "Given a token only jobs use, when it is rotated, then no running job holds the old value, and a job that begins meanwhile refuses before it changes anything"
  - "Given an Access service token or a Turnstile secret, when its rotation runs, then the old one works until the new one is in place"
  - "Given Cloudflare tokens that have already expired or are gone, when the Owner runs the same command, then all of them work again"
  - "Given a token is within its warning window of expiry, when the scheduled check runs, then the Owner is alerted with the rotation command to run, every day until it is replaced, by a check that is red for nothing else"
  - "Given the first scheduled run with a due secret, when it ends, then the Owner has confirmed that its email arrived"
  - "Given the inventory, when the Owner asks, then one command lists every secret with its real date, on the Owner's machine only"
  - "Given a mistyped --rotate name, when the bootstrap runs, then it refuses before it changes anything"
  - "Given the OpenTofu state passphrase, when it is rotated, then every state file is re-encrypted with the new one and a plan with no changes is clean afterwards"
  - "Given a secret that can't be rotated without losing data (the SubjectId pepper), when the inventory lists it, then it says so, and the runbook says what happens if it leaks"
security:
  - "Given any rotation, when it prints or logs, then no secret value appears anywhere but the secret store's input"
  - "Given a rotation is interrupted, when it is run again, then it resumes without leaving any Worker unable to verify or decrypt, or any OpenTofu state unreadable"
  - "Given a deploy stopped at any step, when it runs again, then no secret whose number hasn't changed is made again, and no Worker keeps a Turnstile secret that is about to end"
  - "Given production's or the shared state's passphrase, when it is rotated, then the job waits for the Owner's approval"
  - "Given a pull request or a job, when it runs, then it can't make a token, write a GitHub secret or show an expiry date outside its warning window"
  - "Given a restored copy older than a rotation, when the deploy runs, then the replaced key isn't used"
tasks:
  - "PR 1: bootstrap.sh --rotate tokens, for expired and missing tokens too; starts by 2027-01-25 whatever else has merged"
  - "PR 2: the secret inventory and its gate check"
  - "PR 3: the daily expiry check, its list on the Owner's machine and the drill"
  - "PR 4: production's and the shared root's state passphrases, after OPS-0005 PR 9"
  - "PR 5: generations for the values only Workers hold, Turnstile, the leaked-pepper page"
---

## Intent
Every secret has a known rotation path and a schedule, not only Cadence's claim key. Today the pepper, the state passphrase, Turnstile, the Access service tokens and the Cloudflare API tokens have no procedure, and FU-010 (which rotations CI may run) is open.

## Notes
- FU-010 (which rotations CI may run) is answered by D-431.
- The build follows `development/backlog/plans/OPS-0007.md`, which has the order with the other stories on the same files. Only PR 4 waits for OPS-0005 (its PR 9); a listed dependency would hold PRs 1 to 3 past their date.
- Never put an exact expiry date in the repo.
- The review found one pepper serves both SubjectId (D-11) and backup-code hashing (D-36). A decision to split them is proposed separately; if it lands, the inventory lists both and only the backup-code pepper is rotatable.
- Claim key rotation stays OPS-0001; Tonic's and Fugue's publish keys stay with D-48.
- `development/runbooks/incidents/tofu-state-passphrase-lost-or-leaked.md` and `development/runbooks/incidents/leaked-cloudflare-or-github-token.md` are in paths because OPS-0006's runbook check refuses its `(planned: OPS-0007)` marker once this story's PR notes exist; replace the marker with the real command or runbook.

## Out of scope
Rotating Cadence's claim key (OPS-0001), Owner TOTP enrolment (FER-0007).
