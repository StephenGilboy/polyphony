---
id: FU-542
picked_up_by: "Stephen (environment settings)"
status: "done: fix(FU-542), PR #770"
---

INFRA-0008: the agents' cloud environment's setup script installs the pinned Node (`.node-version`) and pnpm (`packageManager`), and the Playwright browsers' OS libraries, so every session can run the full gate and the hook without a per-session install.

The scripts are in `development/scripts/session/`. Stephen pasted `environment.sh` in the agents' cloud environment on 2026-12-29, and a new session started with Node 26.14.0 and pnpm 12.29.0 first on `PATH` and the browsers' 79 OS packages, in 19 seconds (PR notes, "After the merge"). If a session starts with other versions, see the runbook `development/runbooks/local-gate.md`, "A cloud session's tools".
