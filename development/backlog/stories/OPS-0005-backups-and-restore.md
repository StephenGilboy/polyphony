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
  - edge/packages/backup/**
  - edge/workers/backup/**
  - edge/workers/fermata/**
  - edge/workers/motif-tonic/**
  - edge/workers/motif-fugue/**
  - edge/workers/motif-repertoire/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - edge/pnpm-lock.yaml
  - development/scripts/backup/**
  - development/scripts/lib/merge_lane.py
  - development/scripts/lib/workflow-policy.mjs
  - development/review/risk-paths.toml
  - development/scripts/bootstrap/**
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/infra/**
  - development/scripts/repo-settings/**
  - development/scripts/tests/**
  - infra/modules/storage/**
  - infra/roots/staging/**
  - infra/roots/production/**
  - .github/workflows/deploy.yml
  - .github/workflows/drift.yml
  - .github/workflows/backup-drill.yml
  - .github/workflows/restore.yml
  - development/runbooks/README.md
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/runbooks/lockdown.md
  - development/runbooks/repertoire-restore.md
  - development/runbooks/restore.md
  - development/runbooks/secret-rotation.md
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
  - development/runbooks/incidents/leaked-recovery-key.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/self-hosting.md
  - GLOSSARY.md
depends_on: [INFRA-0004, FER-0002, OPS-0006, FER-0009, CAD-0013, OPS-0010]
decisions: [D-47, D-39, D-99, D-06, D-37, D-46, D-118, D-142, D-351, D-360, D-374, D-376, D-396, D-397, D-398, D-399]
blocked_by_oq: []
acceptance:
  - "Given every store that is the only copy of its data, when the nightly run ends, then each component's data and the generated keys it needs are sealed and signed by its own Worker and kept in the environment's backup bucket"
  - "Given a copy is 30 days old and each of its components has a newer usable one, when the run ends, then it is deleted; no copy is kept past 90 days, and short-lived tables are never copied"
  - "Given a Subject used Forget me after a copy was taken, when that copy is restored, then the safety log is replayed before the environment serves traffic"
  - "Given staging, when the monthly drill runs, then it loads the latest copy into scratch stores, compares every count and hash and a sample of reads, and deletes them"
  - "Given a copy or a drill fails, when the job ends, then the Owner is alerted through OPS-0004's path"
  - "Given a lost store and a usable copy with data for it, when the deploy runs, then the store holds that data and its Worker its old keys before it serves"
  - "Given a first install with no copy, when the deploy runs, then it says there is nothing to restore and carries on"
  - "Given a store with anything in it and no restore marker, or an emptied store that was never lost, when the deploy runs, then no restore writes to it"
  - "Given a restore that stopped at any point, when the deploy runs again, then it finishes from the same copy, and until then the component isn't served and no key is generated for it"
  - "Given a lost store of a component on the roster and no usable copy, when the deploy runs, then it stops before any store is written or key made"
  - "Given only the Owner's recovery key and a copy, with or without Cloudflare's state still there, when the bootstrap recovers and the deploy runs, then Polyphony is restored with every SubjectId unchanged"
  - "Given the Owner approves a one-component restore, when it runs, then the present state is copied first and the same command can undo it"
security:
  - "Given read access to the bucket, when a part is opened, then it is age ciphertext, and the manifest holds no email, SubjectId or key."
  - "Given the backup Worker, when it is taken over, then it holds no Cloudflare token, no key that opens or signs a copy and no store binding, and it can't delete a locked copy"
  - "Given write access to the bucket, when a copy holds a planted or altered part, then that copy is never loaded: an older usable one is used and the plan says so, or the deploy stops"
  - "Given a valid part from staging, or from another component, when it is put in production's Fermata set, then it is refused."
  - "Given an older valid set under a newer name, when it is restored, then the set id doesn't verify."
  - "Given a copy with a part or an index taken out, when the deploy reads it, then that copy is passed over, the plan names the older one it uses, and with none left a rostered component stops the deploy."
  - "Given a lost store, two failed nights and then two copies of the new, empty store, when the deploy runs, then it restores the last copy from before the loss."
  - "Given a rostered component, no copy and a new backup bucket, when the deploy runs, then nothing is written, no key is made and it isn't called a first install."
  - "Given two parts of one component exchanged, when it is restored, then it is refused."
  - "Given a taken-over collector that asks for a set dated next year, when a Worker is asked, then it refuses."
  - "Given write access to the backup bucket only, when the deploy runs, then no live store is emptied."
  - "Given a Grant revoked after the copy, when the copy is restored, then its access and refresh tokens are refused."
  - "Given Lockdown was on in the copy, or was pressed after it, when it is restored, then it is still on."
  - "Given an authenticator or backup set replaced after the copy, when it is restored, then the old one is refused; given it was the authenticator, the starting secret is refused too and only the bootstrap reset lets the Owner in; a backup code from the copy works after that reset only if none was made or spent since."
  - "Given the first enrolment was made after the copy, when it is restored, then the starting secret is refused."
  - "Given the safety log is gone or came from the copy, with or without an enrolment in the copy, when Fermata is restored, then Lockdown is on and no restored factor works."
  - "Given a Subject forgotten after the copy, when it is restored, then no row holds their email before anything serves; given they came back before the copy, then they stay; given the copy fell between the log entry and the delete, then they are still removed."
  - "Given the `backup` Worker's bindings, when it is taken over, then it can read no component's data and can't remove a locked set."
  - "Given a store with one row in it and no marker, when the deploy runs, then it isn't touched; given the one-component command without the approval, then it can't start."
  - "Given a pull request or an unapproved production job, when it runs, then it can't read production's recovery key."
  - "Given an environment whose recipients are set back to older-kind keys, when the bootstrap runs, then it stops and changes nothing (PR 4 removes OPS-0010's one-time replacement)"
  - "Given one component's copy fails, when the run ends, then that component's older copies aren't pruned and the Owner is told."
  - "Given the `backup` Worker's Backblaze key is stolen, when files are planted there under any name or date, or copies are hidden, then none can be read or deleted, and the daily check is red until Backblaze has a recent copy the same as Cloudflare's (copies.test.mjs, outside-store.test.mjs)."
  - "Given the `backup` Worker's Backblaze key is stolen, when it is used to fill the account, then the storage cap the Owner sets in the setup bounds the cost and emails them, and new keys stop it (Owner step 1 in restore.md)."
tasks:
  - "PR 1: the backup package (dump, seal, sign, verify, restore plan)"
  - "PR 2: recovery keys, signing root, and the bucket with its lock and lifecycle"
  - "PR 3: Backup entrypoints and the backup Worker, nightly on staging"
  - "PR 4: Fermata's safety log and the privacy page, then production's copies"
  - "PR 5: the copy outside Cloudflare, at Backblaze B2 (D-399)"
  - "PR 6: the deploy finds lost stores, loads, resumes and puts old keys back"
  - "PR 7: Fermata's last step after a restore"
  - "PR 8: the one-component command and start empty"
  - "PR 9: the recovery file, recover and rotations"
  - "PR 10: monthly drill, production and drift checks, runbooks"
---

## Intent
If data is lost, deleted by mistake or corrupted, installing Polyphony again puts it back as it was, with nothing for the Owner to manage, and the restore has been practised. Backups are personal data too, so they expire with the data's own retention and never bring back someone who asked to be forgotten.

## Notes
- The review found only one mention of recovery ("D1 Time Travel covers recovery", ARP-0004); nothing covered KV, R2 or the Lockdown flag's Durable Object, or a drill.
- Time Travel covers short-term mistakes in D1; the nightly copies cover longer loss, KV, R2 and the keys.
- The safety log holds only SubjectIds, times and a fingerprint, never an email.
- The approved plan (`development/backlog/plans/OPS-0005.md`) has the design, the ten-PR chain and the reviewers' notes to settle in each PR.
- CAD-0008 will keep Owner-disabled Motifs in Cadence's registry, which this doesn't copy. A lost registry rebuilds itself, but a Disabled Motif would come back Online: FU-929 decides whether Cadence gets a `Backup` entrypoint.
- `development/runbooks/incidents/leaked-grant-or-owner-token.md` is in paths because OPS-0006's runbook check refuses its `(planned: OPS-0005)` marker once this story's PR notes exist; replace the marker with the real command or runbook. FER-0009 also finishes that page, and the backups cover the Lockdown flag's Durable Object FER-0009 adds, so this story comes after FER-0009. CAD-0013 adds one line to the same page, so it is ordered before the last PR here; no earlier PR waits for it.

## Out of scope
Backups of the GitHub repo, OpenTofu state (INFRA-0002), and Motifs that live outside this repo (they can export the same `Backup` entrypoint later).
