---
id: OPS-0010
context: Platform
epic: OPS
title: Backups are sealed to post-quantum recovery keys before production's first copy
type: security
wave: null   # before OPS-0005 PR 4 and PR 5
branch: story/OPS-0010-post-quantum-recovery-keys
model_tier: top
paths:
  - edge/packages/backup/**
  - edge/workers/backup/test/**
  - development/scripts/backup/**
  - development/scripts/bootstrap/**
  - development/scripts/environments/**
  - development/scripts/tests/**
  - development/runbooks/bootstrap.md
  - development/runbooks/restore.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [INFRA-0004, FER-0002, OPS-0006]
decisions: [D-47, D-396, D-397, D-399, D-437]
blocked_by_oq: []
acceptance:
  - "Given an environment with no recovery keys, when the bootstrap runs, then both keys it makes are post-quantum hybrid keys, and a part sealed to them opens with either one, here and with the standard age tool"
  - "Given an environment whose recovery keys are the older kind, when the bootstrap runs, then it makes the Owner a new key, takes it back pasted, replaces all four values and drift's copy, and says which older key can be deleted now and which opens copies that still exist"
  - "Given that replacement stopped at any write, when the bootstrap runs again, then it finishes or starts afresh, and no half-replaced environment is ever reported as kept"
  - "Given every data Worker's deploy config with both keys in it, when it is built, then BACKUP_SETTINGS fits a Worker variable, and one that doesn't is refused by name"
  - "Given staging after the change, when the nightly run ends, then each component has a usable copy, and the header of a part read from the bucket shows two hybrid recipients and nothing else"
  - "Given a fixed part sealed once by the standard age tool, when the tests run, then it still opens"
  - "Given a Node that can't make the new keys, when the bootstrap or its dry run starts, then it stops before anything is written and says which Node is needed"
security:
  - "Given a recipient of the older kind, alone or beside a new one, when a deploy or a Worker reads it, then it is refused and nothing is sealed"
  - "Given a new recovery key, when the older key is known, then nothing about the new key, its public half or the signing root can be worked out from it"
  - "Given any refusal or log line of the bootstrap's step, when it is read, then it holds no recovery key, old or new"
  - "Given a bootstrap step that still changes anything when it meets older keys, when the backup Worker is allowed in production, then the gate fails"
  - "Given a replacement cut off at any write and finished later from the saved key, when that run is cut off too, then GitHub's new key is still the last thing written, and no key of the replaced root is accepted"
  - "Given a copy signed under the replaced signing root, when it is judged, then it is refused"
tasks:
  - "One PR: the key format, the bootstrap's replacement, the two refusals, the size check, runbooks"
---

## Intent
A sealed copy can be taken today and opened years later, so what seals it has to outlast the copy. Production has no copies yet. Changing the recovery keys first means that no copy of production's data is ever sealed in the older way.

## Notes
- From FU-904 (FER-0011's finding). The plan holds the sources and the measurements.
- OPS-0005 depends on this story, so PR 4 (production's copies) and PR 5 (Backblaze) merge after it.

## Out of scope
The Ed25519 signature on a copy's index, rotation of recovery keys once copies exist (OPS-0005 PR 9), and every other use of public-key algorithms (FU-904).
