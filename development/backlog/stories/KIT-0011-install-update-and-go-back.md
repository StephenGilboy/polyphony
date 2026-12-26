---
id: KIT-0011
context: Motif
epic: KIT
title: Segue installs what was approved, updates it and goes back, with nothing for the Owner to run
type: security
wave: null   # after KIT-0008 and FER-0024
branch: story/KIT-0011-install-update-and-go-back
model_tier: top
paths:
  - edge/workers/segue/**
  - edge/packages/github-release/**
  - edge/workers/fermata/**
  - edge/pnpm-lock.yaml
  - infra/roots/staging/**
  - infra/roots/production/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/runbooks/secret-rotation.md
  - development/runbooks/incidents/outside-motif-turned-hostile.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [KIT-0008, FER-0024]
decisions: [D-34, D-406, D-415, D-416, D-417, D-419, D-456, D-458]
blocked_by_oq: []
acceptance:
  - "Given the Owner approved a Motif, when a minute or two has passed, then it is Online, and nobody ran a deploy or a command"
  - "Given a newer version was approved or installed itself, then the older one stands in until the new one is ready, only with what both releases allow, and then the new one runs"
  - "Given the Owner goes back a version, then the one left behind runs nothing from the next call, and the earlier one runs without asking GitHub"
  - "Given a fetch that failed, then it is tried again with growing pauses, and Segue reports that it is getting ready"
  - "Given a private repository, then the read-only token Fermata uses is used here too, and without one the page says what is missing"
  - "Given a version Fermata no longer lists for going back (D-456), then its files are deleted; the newest one the Owner approved with a code that ran is always listed"
security:
  - "Given a file at GitHub with other bytes than the approved Release file says, then it isn't kept, the version doesn't start and the one before carries on"
  - "Given an approved Release file that lists more than the working limit for the Motif's code, for one table file or for all its files together, then the version is refused from the listed sizes before any file is fetched, the one before carries on, and Segue records that it is too large"
  - "Given a release that is larger than allowed, slow or endless, then the fetch stops at its limit"
  - "Given an answer that redirects, then the rules of FER-0020 hold: one redirect, only to GitHub's own file host, never with the token"
  - "Given a pause, a removal or Lockdown while files are fetched, then the version doesn't start"
  - "Given an approval that changed while a version was getting ready, then only what is approved at the moment of the switch starts"
  - "Given one Motif whose source answers slowly or badly, then the others install as usual"
  - "Given any fetch, then no log line holds the repository's name or the token"
tasks:
  - "PR 1: reading from GitHub becomes a shared package, unchanged for Fermata"
  - "PR 2: fetching by hash into a bucket of Segue's own"
  - "PR 3: the switch from one version to the next, table files included, and going back"
---

## Intent
Approving is the last thing the Owner does. What was approved turns up and works, stays up to date after its wait, and can be put back.

## Interface
```
bring_into_line(wanted: from Fermata, have: from Segue) -> steps      pure; run every minute and right after an approval is first seen
```

## Notes
- Comparing what is wanted with what is there, and closing the gap, makes every step safe to repeat and needs no order of events.
- **The line about listed sizes came after the epic's review** (2026-12-26, from the review of KIT-0001's PR 3, #688). The Release file's own rules are only an outer bound: 256 files of 64 MiB, so 16 GiB in all. A sandbox has 128 MB of memory for everything, a Worker must start within a second, and D1 takes a statement of 100 KB at most (Cloudflare's limits, as that review read them on 2026-12-26). The approval in epics/KIT.md doesn't cover this line; this story's own plan and plan review do, before it is built.
- **For that plan.** It sets the three working limits, each from a trial in a real sandbox and not from the platform's largest figure. It says how the Owner and the author hear of them early: at best the look-up page and `motif check` refuse by the same rule, so that nobody approves a version that can never run. That needs a pure function in Counterpoint, and those paths. FER-0024's list of states needs one for "too large". A tighter limit never makes an approved Release unreadable.
- **Tests for it.** Each of the three limits exactly at its size and one byte over; many small files whose total is over; sizes whose sum would overflow; with a stand-in GitHub that counts requests, none is made for a refused version. A file that turns out larger than its listed size stops at the listed size.
- Fermata keeps reading only the Release file (D-415). Segue reads the other files, and never a version Fermata didn't name.
- The token is the one of FER-0020, given to both Workers by the deploy. One Owner step, not two.

## Out of scope
The install Tool for an agent, which the 2026-12-22 design had as a later extra: the repository's name is typed on Your Motifs (D-414).
