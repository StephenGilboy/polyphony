---
id: KIT-0013
context: Motif
epic: KIT
title: A removed Motif's data is kept, unless the Owner deletes it, and that can be undone for seven days
type: security
wave: null   # after KIT-0012
branch: story/KIT-0013-keep-or-delete-a-motifs-data
model_tier: top
paths:
  - edge/packages/backup/**
  - development/scripts/backup/**
  - development/runbooks/restore.md
  - edge/workers/fermata/**
  - crates/counterpoint/src/owner_session.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/segue/**
  - development/runbooks/incidents/outside-motif-turned-hostile.md
  - development/runbooks/retention.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FER-0021, KIT-0012]
decisions: [D-34, D-414, D-416, D-419, D-458, D-459]
blocked_by_oq: []
acceptance:
  - "Given the Owner removes a Motif, then its data is kept and the list says 'Removed, data kept'"
  - "Given a removed Motif, when the same repository is added again and approved, then its rows are there"
  - "Given the Owner chooses to delete the data and types a valid code, then the page says until when that can be undone"
  - "Given seven days haven't passed, when the Owner undoes it, then every row is there"
  - "Given seven days have passed, then the data is gone, the database is retired and the Motif's id is free for another repository"
  - "Given the page before deleting, then it says what deleting can't reach: what the Motif sent out, and copies until they expire"
  - "Given a Motif that kept nothing, then removing it doesn't ask about data"
security:
  - "Given an Owner session and no code, when deletion is posted, then nothing is deleted"
  - "Given another repository that asks for the id of a Motif whose data is kept, then it is refused"
  - "Given an undo that races the end of the seven days, then the data is either whole or gone"
  - "Given the same repository number with another owner number, when it is added again, then it is told apart as D-416 says, before it reaches the data"
  - "Given deletion is waiting, then nothing can read or run on that data"
  - "Given data that was deleted, when an older set is restored, then the restore reads Fermata's safety log first and leaves that data out"
  - "Given the safety log is lost too, then the restore says which Motifs may hold data the Owner had deleted, and each comes back paused"
  - "Given the safety log can't be written, then the deletion isn't accepted and nothing is emptied"
  - "Given Segue reports that data is gone, when Fermata didn't order it or the seven days haven't passed, then it is refused and the id isn't freed"
tasks:
  - "PR 1: the order, its record and Segue emptying"
  - "PR 2: the choice, the code and the undo on the Motif's page"
  - "PR 3: a restore reads the deletions first"
---

## Intent
Removing a Motif is safe to do in a hurry, because nothing is lost. Really deleting takes a code and a week.

## Interface
```
POST /oauth/motifs/m/<id>/delete-data   reference, code
POST /oauth/motifs/m/<id>/keep-data
AddedMotifs.list()   also names each installation whose data is to go, and from when; an undo takes it off
AddedMotifs.report() gains data_gone(installation), which frees the id only if Fermata ordered it
```

## Notes
- Segue still only asks Fermata: it sees the order in the list, waits until its time, asks once more, empties the database, and reports.
- Closes FU-918. The page's design is picked (D-414, sixth).
- Segue can't delete a database, only empty it. D1's own history still holds the rows for 30 days, reachable only with the deploy's token. The page's sentence about copies covers that too.

## Out of scope
Exporting a Motif's data for use elsewhere (FU-1040).
