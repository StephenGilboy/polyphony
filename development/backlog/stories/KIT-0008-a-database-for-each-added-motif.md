---
id: KIT-0008
context: Motif
epic: KIT
title: A database for each added Motif, from a pool
type: security
wave: null   # after KIT-0007; beside KIT-0009 and KIT-0010
branch: story/KIT-0008-a-database-for-each-added-motif
model_tier: top
paths:
  - crates/counterpoint/src/outside.rs
  - crates/counterpoint/src/outside/**
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/packages/motif-kit/**
  - edge/workers/segue/**
  - infra/modules/storage/**
  - infra/roots/staging/**
  - infra/roots/production/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/runbooks/deploy.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [KIT-0004, KIT-0007]
decisions: [D-24, D-46, D-47, D-406, D-457, D-458]
blocked_by_oq: []
acceptance:
  - "Given a Motif that asks for a database, when it is first started, then it has an empty one of its own with its tables made"
  - "Given a Motif that asks for none, then it takes none and has no handle"
  - "Given a new version with more table files, when it starts, then only the new ones are applied, each once, and every row is still there"
  - "Given the version before is started again, then it works on the newer tables and every row is still there"
  - "Given few free databases are left, then Segue records it, and an ordinary deploy adds more without touching those in use"
  - "Given no free database is left, when a Motif that needs one is added, then it doesn't start and Segue records why"
  - "Given a database near the size limit, then Segue records it well before writes are refused"
  - "Given any query or table file, then the kit's check, its stand-in and Segue give the same verdict, and the stand-in gives a read Tool a handle that can't write"
security:
  - "Given two Motifs, when either tries any query it can write, then it never reaches the other's rows"
  - "Given a read Tool, when its code tries to change data in any form SQLite has, a WITH before a write, a second statement and a PRAGMA included, then nothing changes and the query is refused"
  - "Given a pause, a removal, going back or Lockdown, or Fermata slow or silent, when one second has passed, then no query passes, reading or writing, also from a call in progress or code that runs on after its answer"
  - "Given a running Motif, when it tries to change its tables, attach a database or read Segue's own records there, then it is refused"
  - "Given a table file that drops, renames or rewrites anything, adds a unique index or a required column with no default, or fails half way, when it is applied, then nothing of it stays and the version before carries on"
  - "Given a database whose stamp is missing or another Motif's, then that Motif stops and nothing is written"
  - "Given a removed Motif's database, when another Motif is added, then it never gets that one"
  - "Given a pool number, a deploy log or a plan, then none holds a Motif's name"
tasks:
  - "PR 1: numbered databases in the storage module, the deploy and the environment check"
  - "PR 2: the slot record, the stamp and taking the next one"
  - "PR 3: the wrapper, reading and writing apart, in Segue and the kit"
  - "PR 4: table files, and the size limit"
---

## Intent
A Motif says that it needs a database and has one. Nobody makes it, names it or looks after it, and it outlives the Motif's code.

## Interface
```
handle in the sandbox    sql.first | sql.all | sql.run | sql.batch      bound values only
judge_statement(sql, Read | Write) -> ok | refused                     pure
judge_table_file(sql)              -> ok | refused                     pure
```

## Notes
- The two judges are pure Rust in Counterpoint, used by `motif check` and the stand-in too, so an author hears it before a release. A list of what is allowed, not of what isn't.
- PR 1 needs nothing from KIT-0007 and could be built first, but it would make resources that nothing uses.
- Start with a pool that lasts years, about 50. An empty database costs nothing (100,000 are included, and a Worker may bind about 5,000; docs read 2026-12-26).
- The storage module has one database for each component, its names have no number, and it sets `prevent_destroy`. Keep that last one.
- The trial measured 57 ms a query through a wrapper that asked for approval each time, and 24 ms without. So the wrapper doesn't ask for each query: it looks at the last yes KIT-0007 keeps while something runs, and refuses when that was asked for more than a second ago (D-456). A query that had already reached D1 can't be called back.

## Out of scope
Files (FU-1038). Copies (KIT-0012). Deleting data (KIT-0013). Moving a Motif to a bigger store.
