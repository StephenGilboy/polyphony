---
id: FU-027
picked_up_by: "OPS-0002"
status: "open"
---

No Dependabot ecosystem covers `.node-version`, the `packageManager` field, `tools.table` (cargo-deny included, since PLAT-0007) or `browsers.table` (ACC-0001; re-record it with `tools.sh record-browsers <platform>` when Playwright is bumped); the quarterly refresh checks them by hand.
