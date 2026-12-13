---
id: FU-262
picked_up_by: "CAD-0009"
status: "open"
---

CTR-0008 for CAD-0009: call `checkUiResource` on every `resources/read` answer with the View URI that was asked for, and `resolveView` before reading; emit only the nested `_meta.ui` form (never the deprecated flat `ui/resourceUri` key); map `Visibility` to MCP's array (`both` is `["model", "app"]`); leave views out of `resources/list`; number its new trust boundary from the next free B.
