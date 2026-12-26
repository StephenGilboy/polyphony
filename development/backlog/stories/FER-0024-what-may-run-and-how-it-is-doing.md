---
id: FER-0024
context: Access
epic: FER
title: Fermata tells Segue which added Motifs may run, and shows the Owner how each is doing
type: security
wave: null   # after FER-0022 and KIT-0007
branch: story/FER-0024-what-may-run-and-how-it-is-doing
model_tier: top
paths:
  - edge/workers/fermata/**
  - edge/workers/segue/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/live/**
  - development/runbooks/lockdown.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FER-0022, KIT-0007]
decisions: [D-34, D-37, D-60, D-414, D-415, D-417, D-419, D-456]
blocked_by_oq: []
acceptance:
  - "Given an approved, running Motif, when Segue asks, then it hears its installation, version, repository number and the exact Release file"
  - "Given a version that installed itself, or one the Owner went back to, when Segue next asks, then it hears that version"
  - "Given a version Segue reports online for the first time, then Fermata records that it ran, and FER-0022's page can offer it; a version that never got ready isn't offered"
  - "Given an update, then Segue also hears which version may stand in until the new one is ready; after going back it hears of none"
  - "Given each state in the Notes, then the Motif's page shows that row's sentence"
  - "Given few or no free databases are left, then Your Motifs says so and that the next deploy adds more"
  - "Given a Motif that answers, then its page says Online; before its files are there, 'Getting ready'; and otherwise 'Not working', with when it last worked"
  - "Given a Motif that made outside requests, then 'What it did' lists each address, how often, how much was sent and what was refused, for 30 days"
  - "Given a Motif that did nothing yet, then 'What it did' says 'Nothing yet.'"
  - "Given Segue stopped reporting, then the page says since when, and doesn't show the last state as now"
security:
  - "Given a paused or removed Motif, one last started before the last Lockdown, or Lockdown on, when Segue asks, then it hears no"
  - "Given Fermata's storage can't answer, then Segue hears that it can't, which is never a yes"
  - "Given Segue reports a state or a number that isn't on the fixed list, or about a Motif or version that isn't approved, then it is refused"
  - "Given anything Segue reports, then no page shows a word of it: only numbers, times and Fermata's own words"
  - "Given anything Segue sends, then no approval, wait, pause or Grant changes; the one record it can add is that an approved version ran"
  - "Given any Worker but Segue, when the environment check reads its config, then a binding to this entrypoint is refused"
tasks:
  - "PR 1: what may run, and Segue asks before each call and timer"
  - "PR 2: the reports"
  - "PR 3: the state and 'What it did' on the Motif's page"
---

## Intent
One place says what may run, and it is the place where the Owner said yes. The Owner can also see that a Motif is well and what it has been doing, without having to trust the Motif's word.

## Interface
```
Fermata entrypoint AddedMotifs     (bound by Segue only)
  mayRun(motif) -> { installation, version, fingerprint, standIn? } | no | unavailable
  list()        -> every Motif that may run: the same, its repository number, its Release files,
                   and the versions to keep for going back
  report(installation, version, state, requests[], refusedAnswers, timers[{ index, lastWorked }])      index in the approved Release file, which has the name
  reportPool(free)                                a number
```

## Notes
- **The fixed list Segue may report, and what the page says.** The words are a start; the plan may better them.

| State | On the page |
| --- | --- |
| online | Online |
| fetching | Getting ready. The version before is still running. (Or: Getting ready.) |
| no database free | Can't start yet: it needs a database and none is free. The next deploy adds more. |
| files differ | Didn't start: its files aren't the ones you approved. |
| manifest differs | Stopped: its code says something else than the version you approved. |
| wrong database | Stopped: its data isn't where it should be. |
| table file refused | Didn't update: the new version would change its tables in a way that could lose data. |
| failing | Not working since (time). It last worked at (time). |
| database nearly full, or full | Its database is nearly full. / Its database is full, so it can't save. |
| too large to copy | Tonight's copy failed: its database is too large. (from KIT-0012) |
| budget used up | It made too many outside requests and has to wait. |
| answers refused | (n) answers were stopped because they linked to a site you haven't approved. |
| timer | (name) last worked at (time). |

- The page's design is picked (D-414, FER-0020's board). This fills in two parts it already has.
- D-415 says no other Worker supplies a word of these pages. That still holds: Segue supplies numbers from a fixed list, and Fermata turns them into words with the Release file it approved.
- The binding goes one way, from Segue to Fermata. The deploy order puts Segue after Fermata and before Cadence, which binds both.
- Served on staging only, like the rest of Your Motifs, until KIT-0014.

## Out of scope
Fetching a release's files (KIT-0011). An email when a Motif stops working.
