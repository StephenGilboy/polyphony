---
id: FUG-0002
context: Publishing
epic: FUG
title: fugue-wasm and the TS binding the Worker uses
status: done
type: domain
wave: null   # after FUG-0001, FUG-0013, CTR-0003 and MOT-0001
branch: story/FUG-0002-fugue-wasm
model_tier: mid
paths:
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - Cargo.toml
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - edge/.oxlintrc.json
  - development/scripts/edge/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/backlog/followups.md
  - crates/fugue-core/src/**
  - crates/fugue-core/tests/**
depends_on: [FUG-0001, FUG-0013, CTR-0003, MOT-0001]
decisions: [D-16, D-24, D-25, D-30, D-33, D-35, D-110, D-114, D-118]
blocked_by_oq: []
acceptance:
  - "fugue-core's checks and rules used by FUG-0003 to FUG-0010 are callable through @polyphony/fugue, in workerd and in Node, with types generated from fugue-core's and fugue-wasm's JSON Schemas and checked by gen:check; the WASM's exports and the package's public names each equal a committed list"
  - "Request text reaches Rust as text; the binding never parses and re-stringifies JSON (FU-075's lesson); wire inputs the shell counted are strict (unknown field, duplicate key, float, negative or out-of-range number refused)"
  - "Errors cross as typed values generated from fugue-wasm's error schema (the core's problems, a wire-shape path, a path-only TooLarge, QueryMismatch, GateMismatch and SameKeyBytes, plus MalformedInput and Internal for failures outside Rust), never thrown strings"
  - "moderate is the one call that gives a Disposition; the binding exposes no decide, check_safety, check_sorter or ModelsAllowed; moderationGate answers only whether to run the models, plus a single-use gate handle holding the facts it saw; and moderate takes only that handle, so it decides on the gate's facts; a gate made for one sender_key refuses to moderate another's Response"
  - "No checked Post, Note, Post index or config crosses into Rust as JSON: each comes from the core's own check, in the same call or as a handle that check made"
  - "Markdown twins print through the binding's textMarkdown and noteMarkdown, from the core's to_subset_markdown (textMarkdown provisional for Overture, FU-352)"
  - "feedAppend takes the (slug, feed_revision) pairs already in the log and appends, in Rust, only the index's Posts not among them; a duplicate pair, a pair not in the index (including one for an older feed_revision of a listed slug), or pairs without an index are refused"
  - "Over the featured-row ceiling, publicPost and featuredList refuse with TooLarge and return no partial answer; no row is dropped or picked"
  - "latest runs in two phases joined by a single-use query handle; phase two pages only if Rust computes the same query as phase one, and otherwise refuses with QueryMismatch, giving no page and no cursor"
security:
  - "Given any argument over its cap (the core's byte limit, or for a wire input or array a cap fugue-wasm derives from the core's limits and exports through limits()), or a string with a lone surrogate, when passed to the binding, then it is refused before it is copied into WASM, with the error from WASM's oversized(entry, argument): the core's own error, or a path-only TooLarge; an oversized model output is passed as missing, which the core Holds"
  - "Given a production bundle of a Worker importing @polyphony/fugue, when inspected, then its WASM exports equal the committed list, no test fixture, test key or fixture marker is present, and neither the package's Node entry nor node:fs is in it; and a Worker that imports the raw bindings fails to lint and to build"
  - "Given the same bytes for the duplicate-key key and any Feed cursor key, or for two Feed cursor keys under different kids, when the keys are created, then they are refused; neither key can be read back from the package"
  - "Given a forged, copied or proxied FugueConfig, PostIndex or FugueKeys, or a forged, reused or missing gate or query handle, when passed to any call, then MalformedInput"
  - "Given a moderation gate that answered Skip, when moderate is called with its handle and real model outputs, then the gate's own Disposition, never Collected"
  - "Given a WASM trap, then that call gets Internal, and later calls answer after the module is reset and handles are rebuilt"
  - "Given a wire input with a wrong shape, when refused, then the error holds its path only, never any part of the input"
  - "Given a Post index for the other environment, or a Post version not in the index, through the binding, then refused (as the core does)"
tasks:
  - wasm-bindgen wrapper exposing only the functions the Fugue Worker stories need
  - generated TS types and a drift check
  - wire and output schemas
  - wire caps in limits()
  - edge-wasm builds fugue-wasm
  - Node loader on the pinned Node
  - export lists and bundle check
  - lint and domain allowlist
---

## Intent
Give the Worker the Rust rules without letting any rule drift into TypeScript.

## Out of scope
The Worker's behaviour.

## Notes
The TypeScript lives in the package `edge/packages/fugue` (`@polyphony/fugue`), not in `edge/workers/motif-fugue/src/core/`, so the publish command (Node) and Overture can use it too (plan, drift 1). `crates/fugue-core/src/**` and `crates/fugue-core/tests/**` are in `paths:` for additive changes only (a missing public constructor or getter); no rule, check or schema changes there, and `crates/fugue-core/schema/**` stays out.
