---
id: FUG-0003
context: Publishing
epic: FUG
title: Fugue Worker - reading Tools over signed Post versions and the Index
type: edge
wave: null   # after FUG-0002 and MOT-0001
branch: story/FUG-0003-reading-tools
model_tier: top
paths:
  - edge/workers/motif-fugue/**
depends_on: [FUG-0002, MOT-0001]
decisions: [D-02, D-04, D-17, D-25, D-30, D-48, D-62, D-75, D-110, D-111, D-112, D-116, D-119]
blocked_by_oq: []
acceptance:
  - "The Tool manifest is built in the domain from code: fugue.latest and fugue.read, each requiring fugue:read, with closed input schemas and readOnlyHint"
  - "Given a signed Index and signed Post versions in Fugue's storage, when fugue.read is called with a slug in the Index, then the Post's Blocks, Poll and Reaction counts, featured Responses, licence and the how-to-answer sentence come back as data"
  - "Given a slug not in the Index, including an unpublished Post, when fugue.read is called, then the answer is the same not-found as for a slug that never existed"
  - "Given Notes and Posts published at different times, when fugue.latest is called with and without a cursor, then items come newest first, once each, with a new cursor"
  - "Every answer carries the Content licence and the open-source line"
  - "wrangler.jsonc has workers_dev false, no routes, Fugue's own storage bindings and no others"
  - "The Worker logs one JSON line per call with request id, subject, tool, outcome, duration and counts"
security:
  - "Given claims signed for another Motif, missing, expired, tampered or with an unknown key, when any Tool is called, then it is refused and nothing is read (B3)"
  - "Given a Post version or Index whose signature fails, whose key id is unknown or that is signed for the other environment, when read, then it is not served and the Tool answers as if unpublished (B16)"
  - "Given an older signed Index put back by someone with storage access, when read, then its sequence is lower than the last seen and it is refused"
  - "Given text in a Post that tells a model to call a Tool, when returned, then it appears only inside the Post's Block data and Fugue's own fields never address a model (B6)"
  - "Given a Tool name not in the manifest, including the Owner's Tools, when called with only fugue:read, then it is refused"
tasks:
  - start from the Motif template (MOT-0001)
  - storage layout for Post versions, the Index and Notes; verification on read
  - src/domain - manifest, answer builders; src/shell - storage reads, the log line
  - synthetic Posts and Notes as fixtures
---

## Intent
Let any connected agent see what Stephen has published since it last looked and read a Post as clean data, from storage it can trust only through signatures.

## Out of scope
Publishing (FUG-0004), answering (FUG-0005), views (FUG-0008), pages (FUG-0010).
