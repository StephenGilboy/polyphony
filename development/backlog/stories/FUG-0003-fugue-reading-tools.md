---
id: FUG-0003
context: Publishing
epic: FUG
title: Fugue Worker - reading Tools over signed Post versions and the Post index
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
  - "The Tool manifest is built in the domain from code: fugue.latest, fugue.search and fugue.read, each requiring fugue:read, with closed input schemas and readOnlyHint"
  - "Given a signed Post index and signed Post versions in Fugue's storage, when fugue.read is called with a slug in the Post index, then the Post's Blocks, Poll and Reaction counts, featured Responses, licence and the how-to-answer sentence come back as data"
  - "Given a slug not in the Post index, including an unpublished Post, when fugue.read is called, then the answer is the same not-found as for a slug that never existed"
  - "Given Notes and Posts published at different times, when fugue.latest is called with and without a cursor, then items come newest first, once each, with a new cursor"
  - "Given published Posts and Notes, when fugue.search is called with words, then matches come back from a D1 full-text index built from the accepted Post index and published Notes only"
  - "Every answer carries the Content licence and the Source line"
  - "The D1 schema and migrations for Notes, Responses, Reactions, Votes, muted senders and drop counts are created here, so reads return empty sets until the writes land"
  - "wrangler.jsonc has workers_dev false, no routes, Fugue's own storage bindings and no others"
  - "The Worker logs one JSON line per call with request id, subject, tool, outcome, duration and counts"
security:
  - "Given claims signed for another Motif, missing, expired, tampered or with an unknown key, when any Tool is called, then it is refused and nothing is read (B3)"
  - "Given a Post version or Post index whose signature fails, whose key id is unknown or that is signed for the other environment, when read, then it is not served and the Tool answers as if unpublished (B16)"
  - "Given a Post index signed with a key id that has been removed from the verifying keys, when read, then nothing in it is served (the answer to a rolled-back Post index, D-112)"
  - "Given text in a Post that tells a model to call a Tool, when returned, then it appears only inside the Post's Block data and Fugue's own fields never address a model (B6)"
  - "Given a draft, unpublished or withdrawn Post, when fugue.search is called with its exact words, then it is not found"
  - "Given FTS5 query syntax, quotes or SQL metacharacters in the words, when searched, then they are treated as plain words through a parameterised query"
  - "Given a Tool name not in the manifest, including the Owner's Tools, when called with only fugue:read, then it is refused"
tasks:
  - start from the Motif template (MOT-0001)
  - D1 schema and migrations for every Fugue table
  - storage layout for Post versions, the Post index and Notes; verification on read
  - src/domain - manifest, answer builders; src/shell - storage reads, the log line
  - synthetic Posts and Notes as fixtures
---

## Intent
Let any connected agent see what Stephen has published since it last looked and read a Post as clean data, from storage it can trust only through signatures.

## Notes
- From FUG-0013's approved plan (D-132): fugue.latest's line becomes "newest first by feed time, once per feed entry; a Post re-enters only when a revision was pushed to feed". The Worker appends the feed log through `feed_candidates` and `feed_append`; the D1 feed log has `UNIQUE(slug, feed_revision)` for Post entries and stores each entry's index generation. On `stale_index` it reloads the signed index from storage and retries once, and if still stale answers with an error and no cursor change; on `feed_tail_after_now` it doesn't append and retries on a later call (FU-218).

## Out of scope
Publishing (FUG-0004), answering (FUG-0005), views (FUG-0008), pages (FUG-0010).
