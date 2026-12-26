---
id: KIT-0010
context: Motif
epic: KIT
title: An added Motif's timers run on the schedule the Owner approved
type: security
wave: null   # after KIT-0007; beside KIT-0008 and KIT-0009
branch: story/KIT-0010-timers-for-added-motifs
model_tier: top
paths:
  - edge/workers/segue/**
  - edge/packages/motif-kit/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [KIT-0007]
decisions: [D-37, D-406, D-419, D-456, D-457]
blocked_by_oq: []
acceptance:
  - "Given an approved timer, then the Motif is woken on its schedule, in the sandbox that may write"
  - "Given a run that is still going when the next is due, then that next one is skipped"
  - "Given a run that failed, then it is tried at its next time, and Segue records when it last worked"
  - "Given an update that drops a timer or runs it less often, then the new schedule holds from the next run"
  - "Given a Motif with no timer, then nothing is scheduled"
security:
  - "Given Fermata doesn't answer, or says paused, removed or locked down, when a timer is due, then nothing runs"
  - "Given a Motif that was started again, then missed runs aren't made up"
  - "Given a timer, then its run has no claims and no person, and the code can tell it from a call"
  - "Given two alarms for one moment, then the Motif runs once"
  - "Given a run that never ends, then it is stopped at its limit"
  - "Given a run in progress, when the Motif is paused, removed or gone back from, or Lockdown is pressed, or Fermata can't be asked, then within two seconds the run is recorded as stopped and nothing more of it is started; code that runs on reaches nothing and ends at its own limits"
tasks:
  - "PR 1: the alarm, the check before each run, and ending one"
---

## Intent
A Motif can keep itself fresh without anyone asking, and stops doing so the moment the Owner says stop.

## Interface
```
timer(name) -> void      called by Segue in the sandbox; the kit hands it to the author's code
```

## Notes
- The alarm is in the Durable Object KIT-0007 makes for each Motif, so no single run starts many sandboxes at once (Cloudflare allows ten for one object).
- It uses the stand-in for approvals until FER-0024.

## Out of scope
Schedules finer than the Release file allows. Telling the Owner what a run found.
