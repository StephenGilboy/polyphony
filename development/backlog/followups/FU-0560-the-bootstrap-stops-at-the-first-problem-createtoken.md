---
id: FU-560
picked_up_by: "After #71 merges; the next story that changes the bootstrap"
status: "open"
---

The bootstrap stops at the first problem: `createToken` in `development/scripts/bootstrap/lib/bootstrap.mjs` throws on the first unknown permission group partway through a run, so Stephen meets missing groups one run at a time. Before writing anything, resolve every token spec's permission groups and scopes and check every other prerequisite (tools, inputs, variables), read-only, and print every problem in one list (`AGENTS.md`, Habits: pre-flight before any human step). Permission groups: done in OPS-0004 (`missingPermissionGroups`: every token's groups, checked once, read-only, before the first write, all gaps in one error). Still open: tools, inputs and variables.
