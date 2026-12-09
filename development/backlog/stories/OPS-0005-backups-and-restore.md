---
id: OPS-0005
context: Platform
epic: OPS
title: Backups and restore - scheduled exports, a restore drill on staging, and backups that respect Forget me
type: infra
wave: null   # after FER-0002 and FER-0009
branch: story/OPS-0005-backups-and-restore
model_tier: top
paths:
  - development/scripts/backup/**
  - development/scripts/tests/backup/**
  - infra/modules/backups/**
  - infra/roots/staging/backups.tf
  - infra/roots/production/backups.tf
  - development/runbooks/restore.md
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
depends_on: [INFRA-0004, FER-0002, OPS-0006, FER-0009]
decisions: [D-47, D-39, D-99, D-06, D-37, D-46]
blocked_by_oq: []
acceptance:
  - "Given every D1 database, KV namespace and R2 bucket that holds data not rebuilt from a content source, when the daily backup job runs, then each is exported to the environment's backup bucket with a manifest of what was copied"
  - "Given a backup older than the shortest retention it contains, when the job runs, then it is deleted, so no backup outlives D-39 or D-99"
  - "Given a Subject used Forget me after a backup was taken, when that backup is restored, then the restore replays the forget log before the environment serves traffic"
  - "Given staging, when the monthly restore drill runs, then it restores the latest backup into a scratch environment, checks row counts and a sample of reads against the manifest, and tears the scratch environment down"
  - "Given a backup or drill fails, when the job ends, then the Owner is alerted through OPS-0004's path"
  - "Given content that comes from a signed content source (Tonic, Fugue's Posts), when the runbook is followed, then it says to republish from the source instead of restoring storage"
security:
  - "Given someone with read access to the backup bucket, when they open a backup, then personal data in it is encrypted with a key that is not stored in the bucket"
  - "Given the backup job's token, when it is used, then it can read the stores it backs up and write only the backup bucket, and it expires"
tasks:
  - list every store and whether it is rebuilt from a source or must be backed up
  - scheduled export job (D1 export API, KV and R2 copies), run from CI or a scheduled Worker as the plan decides
  - forget log that survives restores
  - restore script and monthly drill on staging
  - restore runbook, including D1 Time Travel for recent mistakes
---

## Intent
If data is lost, deleted by mistake or corrupted, it can be restored, and the restore has been practised. Backups are personal data too, so they expire with the data's own retention and never bring back someone who asked to be forgotten.

## Notes
- The review found only one mention of recovery ("D1 Time Travel covers recovery", ARP-0004); nothing covered KV, R2 or the Lockdown flag's Durable Object, or a drill.
- Time Travel covers short-term mistakes in D1; exports cover longer loss and account-level mistakes.
- The forget log holds only SubjectIds and times, so it can itself be kept without holding emails.
- The plan proposes a decision for backup retention and encryption if D-39 and D-99 don't already settle it.
- `development/runbooks/incidents/leaked-grant-or-owner-token.md` is in paths because OPS-0006's runbook check refuses its `(planned: OPS-0005)` marker once this story's PR notes exist; replace the marker with the real command or runbook. FER-0009 also finishes that page, and the backups cover the Lockdown flag's Durable Object FER-0009 adds, so this story comes after FER-0009.

## Out of scope
Backups of the GitHub repo and the private content sources (GitHub holds those), OpenTofu state (versioned in R2 by INFRA-0002).
