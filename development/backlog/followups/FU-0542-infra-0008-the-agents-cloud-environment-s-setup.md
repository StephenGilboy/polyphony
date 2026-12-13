---
id: FU-542
picked_up_by: "Stephen (environment settings)"
status: "open"
---

INFRA-0008: the agents' cloud environment's setup script installs the pinned Node (`.node-version`) and pnpm (`packageManager`), and the Playwright browsers' OS libraries, so every session can run the full gate and the hook without a per-session install.
