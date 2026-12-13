---
group: "2026-12-07 CI time"
---

### D-270 On a pull request the gate checks only what the change affects; main runs everything [PROPOSED 2026-12-10; written by PLAT-0010; asked for by Stephen 2026-12-10; amends D-21 (a pull request's run may be narrower than main's), extends D-127's pull-request skip to the whole gate]
- On a pull request, CI plans the run with the **base commit's** `development/scripts/affected.py` from the paths the pull request changes. Changed crates and edge packages, and every crate and package that depends on them (Cargo path dependencies, pnpm `workspace:` dependencies, a WASM crate's edge package, and files one member reads from another), get the Rust and edge steps; nothing else does. Steps that check the whole repository (backlog, advisories, fmt, the Counterpoint edge-feature check, edge-scripts, the repo-wide lint checks, workflows, secrets, owner-name) always run.
- Everything runs when a change touches a lockfile, the toolchain or node pins, a root-level file, a workflow, the gate's scripts, infra, an edge package's `package.json` or Wrangler config, any file the gate's scripts read, or any path the rules can't place; and on every push to `main` and any run without a plan.
- A step that isn't affected passes and says so; no job is skipped, and the required `check` still needs every job's success.
*Why:* a pull request's `check` should cost what the change can break (the monorepo pattern Stephen asked for), while `main`'s full run catches anything the graph misses, before a deploy.
*Alternatives:* every pull request runs everything (the PLAT-0009 position; 6 to 8 minutes for a docs or one-package change); pnpm's and Cargo's own change filters (two detectors, neither sees the WASM link or cross-package reads); skipping jobs with path filters (a skipped required job counts as passing).
