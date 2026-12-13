---
id: FU-020
picked_up_by: "CTR-0003"
status: "closed: CTR-0003 (PR #49): parseManifest, visibleTools and acceptManifest go through `ToolManifest::from_json`"
---

`parseManifest` calls `ToolManifest::from_json`, not plain serde: only `from_json` applies the size and depth limits, and Values built by JS bridges have no recursion limit.
