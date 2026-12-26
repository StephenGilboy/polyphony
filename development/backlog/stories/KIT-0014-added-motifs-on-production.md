---
id: KIT-0014
context: Motif
epic: KIT
title: Added Motifs open on production, after the whole path is proved on staging
type: security
wave: null   # after everything above; the Owner approves the release
branch: story/KIT-0014-added-motifs-on-production
model_tier: top
paths:
  - edge/workers/backup/**
  - development/scripts/backup/**
  - edge/workers/fermata/**
  - edge/workers/cadence/**
  - edge/workers/segue/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/live/**
  - development/runbooks/added-motifs.md
  - development/runbooks/owner-sign-in.md
  - development/self-hosting.md
  - README.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [CAD-0016, KIT-0005, KIT-0009, KIT-0010, KIT-0012, KIT-0013]
decisions: [D-46, D-47, D-371, D-405, D-414, D-456, D-459]
blocked_by_oq: []
acceptance:
  - "Given the sample Motif in a repository of its own, when the Owner adds it on staging, then an app the Owner connects uses it, and no Polyphony release was made"
  - "Given the sample on staging, then an update installs after its wait, going back works, pausing stops it at the next call, and removing takes it from every app"
  - "Given staging's Segue and its databases are wiped, when the normal deploy runs, then the sample is back with its rows"
  - "Given Segue is stopped on staging, then only the added Motifs are Offline and nobody is signed out"
  - "Given every open follow-up tied to this release is closed, when the Owner approves the run, then production serves Your Motifs"
  - "Given production and no Motif added, then Your Motifs says so, and everything else is as before"
  - "Given the sample on production with a few rows, when a night has passed, then that night's set and its copy outside Cloudflare both hold it and pass the check, and the release isn't done before that"
  - "HUMAN: the Owner adds the sample on production, connects Claude Code and claude.ai with it ticked, uses it from each, and removes it after the night's copy was checked"
security:
  - "Given the hostile sample on staging, when it tries every way out from the trial, then each fails and the refusals are in 'What it did'"
  - "Given the sample on staging during a call, a timer run and work after its answer, when it is paused, then the time until the caller is told and until the last request and query passes is measured, and both of D-456's bounds hold"
  - "Given the pages now say what is enforced, then each sentence names the test that proves it"
  - "Given production, when a Visitor lists, calls, signs in or opens any page, then nothing shows whether a Motif was added"
  - "Given Lockdown on production, then the sample stops, and stays paused when Lockdown is cleared"
tasks:
  - "PR 1: the live checks for the whole path on staging"
  - "PR 2: the pages' final sentences, and the runbooks"
  - "PR 3: Segue and Your Motifs on production, waiting for the Owner's approval"
---

## Intent
The Owner can add a real Motif to the real site and forget about the machinery. The sample goes first, so the first Motif that matters isn't the test.

## Interface
```
nothing new
```

## Notes
- FER-0020's pages say that nothing runs yet, and leave out 'Nothing else in your Cloudflare account' and 'nowhere else' (FU-916). They come in here.
- Whether claude.ai accepts a Scope it didn't ask for has never been tried, because it can't pass staging's Access. If it doesn't, added Motifs work in Claude Code only until a follow-up solves it. REP-0008 may answer this sooner.
- **Owner steps:** one small public repository for the sample (creating one is the Owner's), the read-only GitHub token if a Motif's repository is private, and the approval.
- The first real Motif lives in its own repository and is planned there. Nothing here names it.

## Release gate
- `development/scripts/numbers.sh index followups --open --release KIT-0014` lists nothing. Today it lists FU-896, which gets a fix PR of its own, and FU-916, which closes with this story's PR 2.
- Production's nightly copies and their copy outside Cloudflare are running (OPS-0005), and their alert has been seen to work.

## Out of scope
Keys and request rules (KIT-0015). Files (FU-1038). Other people's use of an added Motif (D-418).
