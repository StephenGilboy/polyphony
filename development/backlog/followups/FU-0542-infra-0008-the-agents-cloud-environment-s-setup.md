---
id: FU-542
picked_up_by: "Stephen (environment settings)"
status: "open"
---

INFRA-0008: the agents' cloud environment's setup script installs the pinned Node (`.node-version`) and pnpm (`packageManager`), and the Playwright browsers' OS libraries, so every session can run the full gate and the hook without a per-session install.

The scripts are in `development/scripts/session/`. Still to do: Stephen pastes `environment.sh` in the agents' cloud environment settings, and a new session shows that it worked (runbook `development/runbooks/local-gate.md`, "A cloud session's tools"). Then this closes.
