---
id: FUG-0003
context: Publishing
epic: FUG
title: Fugue Worker - reading Tools over signed Post versions and the Post index
status: done
type: edge
wave: null   # after FUG-0002 and MOT-0001
branch: story/FUG-0003-reading-tools
model_tier: top
paths:
  - edge/workers/motif-fugue/**
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - development/scripts/deploy/held.json
  - development/scripts/deploy/lib/workers.mjs
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/tests/deploy/**
  - development/runbooks/deploy.md
  - development/backlog/followups.md
  - development/backlog/readiness.md
  - development/backlog/stories/FUG-0003-fugue-reading-tools.md
depends_on: [FUG-0002, MOT-0001]
decisions: [D-02, D-04, D-17, D-25, D-30, D-48, D-62, D-75, D-110, D-111, D-112, D-116, D-119]
blocked_by_oq: []
acceptance:
  - "The Tool manifest is built in the domain from code: fugue.latest, fugue.search and fugue.read, each requiring fugue:read, with closed input schemas"
  - "Given a signed Post index and Post versions in Fugue's storage, when fugue.read is called with a slug in the Post index, then the Post's Blocks, Poll and Reaction counts, featured Responses, the Content licence, the Source line and the core's fixed how-to-answer sentence come back as data, the Post re-accepted in Rust from the verified index, the slug and its stored bytes"
  - "Given a slug not in the Post index, including an unpublished Post, a Post whose version is missing from storage, and any slug while no valid Post index is stored, when fugue.read is called, then the answer is the same not-found bytes as for a slug that never existed"
  - "Given Notes and Posts published at different times, when fugue.latest is called with and without a cursor, then items come newest first by feed time, once per feed entry, a Post re-entering only when a revision was pushed to feed, with a new cursor; Post items carry slug, title and summary and Note items the Note, never the index generation or feed revision"
  - "fugue.latest appends to the feed log only through feedAppend, in one D1 batch, under one entry per Post feed revision and one per Note (partial unique indexes); on stale_index it reloads the Post index and retries once, else answers unavailable with no new cursor; on feed_tail_after_now it appends nothing"
  - "Given published Posts and Notes, when fugue.search is called with words, then matches come back from a D1 FTS5 index kept in step, in Rust and bounded per call, with the accepted Post index and the published rows of notes, every hit re-checked in Rust against the Post index being served and the Note's row"
  - "Given a Note that is unpublished, when fugue.search is called with its words, then it is not returned, and the next sync removes it from the search index"
  - "Every Tool answer, the not-found included, carries the Content licence and the Source line from required config; a call the pipeline refuses is a Contract error with a fixed message"
  - "The D1 schema for Notes, Responses, Reactions, Votes, muted senders, drop counts, the feed log, the search index, the index state and duplicate keys is created here as append-only migrations, so reads return empty sets until the writes land"
  - "wrangler.jsonc has workers_dev and preview_urls false at every level, no routes, and exactly the D1 binding DB and the R2 binding POSTS, named polyphony-fugue-<env>; staging and production ids are placeholders the guard refuses until FUG-0011 provisions them"
  - "The deploy pipeline, through repoComponentsFor, skips every Worker on the held list in both environments, and so do the production live check and its workers.dev lookup; the deploy runbook says so; motif-fugue is on it until FUG-0011"
  - "The Worker logs one JSON line per call with request_id, subject, grant_id, motif, tool, outcome, reason, kid, duration_ms and counts; never the words, cursor, slug, Post text, claims or a key"
  - "Given no config, no index verifying keys, either Fugue secret missing, or any of them refused, when any Tool is called, then every call is refused and the log names the problem, never the value"
security:
  - "Given claims signed for another Motif, missing, expired, tampered or with an unknown key, when any Tool is called, then it is refused and nothing is read (B3)"
  - "Given a Post index whose signature fails, whose key id is unknown or that is signed for the other environment, or a Post version whose bytes don't hash to the version that index lists, when read, then it is not served and the Tool answers as if unpublished (B16)"
  - "Given a Post index signed with a key id that has been removed from the verifying keys, when read, then nothing in it is served (the answer to a rolled-back Post index, D-112)"
  - "Given a validly signed Post index whose generation is below one Fugue already accepted, including one an isolate still holds in its cache, when read, then nothing in it is served"
  - "Given text in a Post that tells a model to call a Tool, when returned, then it appears only inside the Post's Block data and Fugue's own fields never address a model (B6)"
  - "Given a draft, unpublished or withdrawn Post, when fugue.search is called with its exact words, then it is not found"
  - "Given FTS5 query syntax, quotes or SQL metacharacters in the words, when searched, then they are treated as plain words through a parameterised query"
  - "Given a Tool name not in the manifest, including the Owner's Tools, when called with only fugue:read, then it is refused"
  - "Given index verifying keys holding a private member, a non-Ed25519, small-order or non-canonical key, or a repeated kid, when Fugue starts, then it loads no keys, serves no Post and logs the problem by name"
  - "Given a Cadence claims token signed by a key that is also an index verifying key, when stored as the Post index, then it is not accepted"
  - "Given a Feed cursor that is tampered, expired, signed with an unknown key or for the other environment, when fugue.latest is called, then it restarts from the newest page and never errors"
  - "Given arguments over their cap, with unknown keys, a __proto__ key, a lone surrogate or non-string values, when any Tool is called, then invalid_arguments and nothing is read"
  - "Given the production bundle, then it holds no test key, claims marker, fixture marker or input from the testkits, test or fixture paths"
  - "Given an FTS row for a Post the served index no longer lists at that version, when searched with its words, then it is not returned"
tasks:
  - "fugue-core: the signed Post index envelope and its key set, the index floor, search words, search text, the search sync and the search page, the public latest item, the how-to-answer sentence, schema titles"
  - "fugue-wasm and @polyphony/fugue: verifyPostIndex, indexAtLeast, the search exports, latestPage with Post and Note texts; acceptVerifiedPostIndex leaves the public API"
  - "edge/workers/motif-fugue from the Motif template: domain (manifest, args, config, tools), shell (pipeline with an async runner, storage, entrypoint), D1 migrations, wrangler.jsonc"
  - "the deploy hold: held.json, componentsFor and repoComponentsFor, the deploy runbook, deploy tests"
  - "backlog: FU rows, closings and re-pointings, PR notes"
---

## Intent
Let any connected agent see what Stephen has published since it last looked and read a Post as clean data, from storage it can trust only through signatures.

## Interface
`FugueMotif extends WorkerEntrypoint<Env>`, reached only over a service binding from Cadence: `manifest(): Promise<string>` and `call(signedClaims, tool, argsJson): Promise<string>` (a ToolResult as JSON text). Tools: `fugue.latest {cursor?}`, `fugue.search {words}`, `fugue.read {slug}`, each needing `fugue:read`. Bindings: D1 `DB`, R2 `POSTS` (`index/current`, `posts/<sha256 hex>`). Config from `env`: `FUGUE_CONFIG`, `FUGUE_INDEX_VERIFYING_KEYS`, `FUGUE_DUPLICATE_KEY_SECRET`, `FUGUE_CURSOR_KEYS`, `CADENCE_ISSUER`, `CADENCE_VERIFYING_KEYS`. See the approved plan, Approach 3.

## Out of scope
Publishing (FUG-0004), answering (FUG-0005), views (FUG-0008), pages (FUG-0010).
