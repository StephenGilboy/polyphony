---
id: PLAT-0001
context: Platform
epic: PLAT
title: Workspace, toolchain pins and licences
status: done
type: platform
wave: 0
branch: story/PLAT-0001-workspace
model_tier: mid
paths:
  - Cargo.toml
  - Cargo.lock
  - rust-toolchain.toml
  - clippy.toml
  - rustfmt.toml
  - .cargo/**
  - crates/counterpoint/Cargo.toml
  - crates/counterpoint/src/lib.rs
  - edge/package.json
  - edge/pnpm-workspace.yaml
  - edge/pnpm-lock.yaml
  - edge/tsconfig.base.json
  - .node-version
  - LICENSE-MIT
  - LICENSE-APACHE
  - .gitignore
  - .editorconfig
  - development/scripts/tests/workspace/**
  - development/backlog/plans/PLAT-0001.md
  - development/backlog/pr-notes/PLAT-0001.md
  - development/backlog/stories/PLAT-0001-workspace-and-toolchain.md
  - development/backlog/stories/PLAT-0002-gate-and-ci.md
depends_on: []
decisions: [D-01, D-16, D-28, D-06]
blocked_by_oq: [OQ-11]
acceptance:
  - "cargo build --workspace succeeds offline after cargo fetch"
  - "clippy denies unwrap_used, expect_used and panic outside tests and forbids unsafe_code"
  - "the counterpoint crate compiles for wasm32-unknown-unknown"
  - "pnpm install with --frozen-lockfile succeeds and every dependency version in edge package.json files is exact"
  - "tsconfig.base.json enables strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes and verbatimModuleSyntax"
  - "Node and pnpm versions are pinned by .node-version and the packageManager field, and nothing else declares them"
tasks:
  - Cargo workspace (edition 2024, resolver 3), [workspace.lints], [workspace.dependencies] with serde, serde_json, thiserror, schemars, ed25519-dalek, base64, sha2, hmac, proptest, wasm-bindgen pinned exactly
  - rust-toolchain.toml with wasm32-unknown-unknown target, rustfmt, clippy
  - "empty counterpoint crate with a doc comment and #![forbid(unsafe_code)]"
  - pnpm workspace with savePrefix '' in pnpm-workspace.yaml (pnpm no longer reads its settings from .npmrc), pmOnFail error, dependency build scripts blocked by default; tsconfig.base.json
  - shell suite development/scripts/tests/workspace/ with one scenario per acceptance line, plus exact Rust pins and clean fmt/clippy
  - .node-version and packageManager pins
  - licences per OQ-11 default
---

## Intent
A workspace an agent can build in, with every version pinned and the strictness from D-16 switched on before any real code exists.

## Interface
No product code. `crates/counterpoint/src/lib.rs` contains only the crate doc comment:
`//! Counterpoint: the contract between Cadence and every Motif. See GLOSSARY.md.`

## Notes
- Pin current stable releases of the Rust toolchain, Node, pnpm and wasm-bindgen, and record the chosen versions in PR notes. No Docker image (D-28).
- The repo's home (OQ-13) must be answered before this story's PR can be opened; the work itself does not depend on it.

## Out of scope
The gate script (PLAT-0002), CI (PLAT-0002), any Worker.
