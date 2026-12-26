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
  - development/scripts/deploy/**
  - development/scripts/tests/**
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
  - "Given a removed Motif, when the same repository is added again and approved, then the stamp is written anew before its first start (D-458) and its rows are there"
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
  - "Given the seven days are over and the safety log can't be written, then nothing is emptied and the next hourly run tries again"
  - "Given a deletion that was undone, or whose seven days haven't passed, when any set is restored, then no row is lost"
  - "Given data that was kept through a removal and an adding, and deleted later, when a set from before the removal is restored, then that data is left out too"
  - "Given an order that is final, when an undo is posted, then it is refused, and no later copy holds that database"
  - "Given an order that is final, when Segue can't reach Fermata or hasn't confirmed that it copies that database no more and that no copy of it is running, then no entry is written and nothing is emptied"
  - "Given a copy of an added Motif whose signed time is within a few days of the 90-day limit, also one whose entry has just expired, when it is restored, then it is refused, however new the stored object is"
  - "Given an entry in the safety log, then it holds the pool number and never the Motif's name or installation"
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
AddedMotifs.list()   also names each installation whose data is waiting to go, is final (stop copying) or is to be emptied (the entry is written);
                     an undo takes it off while it waits
AddedMotifs.report() gains the pool number, a number only;
                     copying_stopped(installation), without which Fermata writes no entry;
                     data_gone(installation), which frees the id only if Fermata ordered it
```

## Notes
- Fermata keeps the time and Segue only asks. The order is waiting for seven days, then final, then to be emptied (D-459 says why in that order). Segue asks once more right before it empties, and reports.
- `SafetyFact` is a closed list of kinds. The new one changes the Glossary's row and how the restore reads the log. The hourly run writes a missing entry again while Fermata's database still has the order.
- A pool number that Fermata already has for another Motif is refused, and one that changed for the same Motif too.
- **For the plan** (from the epic's third review):
  - It picks the few days before the 90-day limit in which a copy is refused, and uses the signed time, never the stored object's age.
  - A retired number's copies always stay for the whole 90 days, because an old set goes only when each component has a newer copy. The page says 90 days, or the Worker drops them after 30.
  - A Fermata restored from before the order would say "Removed, data kept". The restore puts the entry into its record, so that the id is freed and adding the Motif again works.
  - A number the safety log names, or a database that isn't empty, is never given out, also when Segue's records come back from an earlier day.
  - The hourly run writes only facts younger than 89 days again (`REFILL_SECONDS`). Say which holds for this kind.
- Closes FU-918. The page's design is picked (D-414, sixth).
- Segue can't delete a database, only empty it. D1's own history still holds the rows for 30 days, reachable only with the deploy's token. The page's sentence about copies covers that too.

## Out of scope
Exporting a Motif's data for use elsewhere (FU-1040).
