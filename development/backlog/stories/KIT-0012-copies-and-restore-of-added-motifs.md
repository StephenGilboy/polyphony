---
id: KIT-0012
context: Motif
epic: KIT
title: Added Motifs come back from the nightly copies, code and data
type: security
wave: null   # after KIT-0011 and OPS-0005
branch: story/KIT-0012-copies-and-restore-of-added-motifs
model_tier: top
paths:
  - edge/workers/segue/**
  - edge/packages/backup/**
  - edge/workers/backup/**
  - development/scripts/backup/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - .github/workflows/**
  - development/runbooks/restore.md
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [OPS-0005, KIT-0011]
decisions: [D-396, D-419, D-456, D-458, D-459]
blocked_by_oq: []
acceptance:
  - "Given a night, then every added Motif's database, and the files of every version the Owner can go back to (D-456) are in the set, sealed and signed like the rest"
  - "Given a Motif added today, then tonight's set has it, and nobody changed a file in the repository"
  - "Given Segue and its databases are gone, when the normal deploy runs, then every Motif is back with its version, settings and rows, paused, with GitHub not needed"
  - "Given only one Motif's database is lost or bad, then that one alone can be brought back, and the others keep running"
  - "Given a database too large for one safe copy, then the copy fails loudly for that Motif only, Segue reports it, and it had warned before"
  - "Given the plan before a restore, then it says for each pool number the copy's time and what comes back"
security:
  - "Given a restored Motif, then neither its Tools nor its timers run until a code starts it"
  - "Given a database that is empty where Segue's record says it held data, then it isn't copied over good copies, and its Motif stops"
  - "Given a copy that isn't signed by Segue's key, or that names another pool number, then it isn't loaded"
  - "Given Segue, then it can't read, change or delete any earlier copy"
  - "Given a public log, plan or file in the repository, then none names an added Motif"
  - "Given a missing or failed copy of an added Motif, then the alert OPS-0005 has goes out and names only the pool number"
tasks:
  - "PR 1: Segue's declaration, one component for each pool number"
  - "PR 2: the restore in the deploy"
  - "PR 3: bringing back one Motif, with the runbook and the privacy page"
  - "PR 4: the rehearsal on staging"
---

## Intent
The Owner asked never to manage a backup, and that a reinstall brings everything back. This makes that true for Motifs Polyphony has never heard of.

## Interface
```
Segue entrypoint Backup      as every Worker that owns data has (OPS-0005)
```

## Notes
- **The list of what must have a copy** is a committed file today (`development/scripts/backup/started.json`, and the drift check). An added Motif can't be in it. The plan starts by settling how the deploy learns which pool numbers held data when Segue's own record is lost too: the newest signed set names them.
- Reading a whole database in one batch is the only safe way found: page by page broke 7 of 10 copies in the trial. One result is capped at 50 MB, which sets KIT-0008's limit.
- The restore is OPS-0005's PR 6, which isn't built yet. This story and KIT-0013 wait for that and not only for the nightly copies.
- Data the Owner deleted is KIT-0013's: it comes next, before production, and adds the reading of the safety log to the restore.
- Release files are kept by hash, so a night adds only new ones.
- Going back to a minute with D1's own history needs the deploy's token, so it stays the workflow OPS-0005 has.

## Out of scope
Copies on production before KIT-0014 puts Segue there.
