---
id: KIT-0004
context: Motif
epic: KIT
title: motif check and motif release - judge a Motif as Polyphony will, then write its release
type: security
wave: null   # after KIT-0003
branch: story/KIT-0004-motif-check-and-release
model_tier: top
paths:
  - edge/packages/motif-kit/**
  - edge/pnpm-lock.yaml
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [KIT-0001, KIT-0003]
decisions: [D-24, D-46, D-405, D-406]
blocked_by_oq: []
acceptance:
  - "motif check builds the Motif and says pass, or every problem it found with the file to change"
  - "motif check prints what the Motif asks for, in the plain terms the Owner will be shown"
  - "motif release does what check does, then writes release.json and the files it lists, and nothing else"
  - "the same source, lockfile and kit give the same bytes, and so the same fingerprint"
  - "release.json lists every package that ended up in the bundle, with its version"
  - "the starter's GitHub workflow tests, runs motif release and publishes the files on a release of the author's repository when a version tag is pushed"
security:
  - "Given a Motif whose built Worker serves other Tools than release.json would list, when it is checked, then it fails"
  - "Given a table file that drops, renames or rewrites, when it is checked, then it fails and says that tables may only grow"
  - "Given a table file changed since the last release, when it is checked in a repository that has that release's tag, then it fails"
  - "Given a version tag that differs from the version in motif.json, when the starter's workflow runs, then it publishes nothing"
  - "Given a bundle that would load code from outside itself, when it is built, then it fails"
  - "Given the starter's workflow, when it runs, then only the publishing job may write to the repository, that job runs no test or package script, and every action is pinned to a commit"
  - "Given a pull request from a fork, when the starter's workflow sees it, then nothing is published"
tasks:
  - "PR 1: the build and motif check"
  - "PR 2: motif release, the same-bytes test and the starter's workflow"
---

## Intent
An author should learn that Polyphony would refuse their Motif on their own machine, not after publishing it, and what is published must be exactly what was judged.

## Notes
- Which statements a table file may hold needs a real reading of SQLite's grammar, or running the file and comparing the tables before and after. The plan chooses and says what each misses.
- Fingerprints prove that a release didn't change, not that it matches its source. The threat model says so.
- The command never talks to Polyphony or Cloudflare and needs no token.

## Out of scope
Checking packages against public advisories, and comparing with the release the Owner approved: both belong to approval (phase 2). Switching immutable releases on in the author's repository: the starter's README says how.
