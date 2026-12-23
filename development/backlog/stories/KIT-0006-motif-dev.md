---
id: KIT-0006
context: Motif
epic: KIT
title: motif dev - use a Motif from your own agent while you write it
type: security
wave: null   # after KIT-0003
branch: story/KIT-0006-motif-dev
model_tier: top
paths:
  - edge/packages/motif-kit/**
  - edge/pnpm-lock.yaml
  - development/runbooks/motif-kit.md
  - development/threat-model.md
depends_on: [KIT-0003]
decisions: [D-13, D-24, D-405]
blocked_by_oq: []
acceptance:
  - "motif dev prints an address on the author's machine, and an MCP client connected to it can list and call the Motif's Tools"
  - "a saved change is served on the next call, and a change that breaks the Motif says why without stopping"
  - "the database is kept between runs, and one flag starts it empty"
  - "the author can choose which Scopes the session holds, to see what a client without one sees"
  - "Given a Motif with no Tools yet, when a client connects, then the list is empty and motif dev says how to add one"
security:
  - "Given motif dev, when it starts, then it listens only on the machine's own loopback address"
  - "Given a web page open in the author's browser, when it calls the address, directly or through a name that points at loopback, then the Host and Origin checks refuse it"
  - "Given an address the Motif didn't declare, when its code fetches it under motif dev, then it is refused as in tests"
tasks:
  - "the loopback MCP endpoint over the stand-in, then reload"
---

## Intent
Tests show that a Tool answers. Using it from a real agent shows whether the answer is any good, and an author should get that without publishing or installing anything.

## Notes
The server half should come from the MCP SDK Cadence already uses, at the version pinned here. No sign-in: it serves one person's own machine and holds test data.

## Out of scope
Connecting to a deployed Polyphony. Any address that isn't loopback.
