---
id: FU-350
picked_up_by: "FUG-0003..FUG-0010 (their plans)"
status: "open"
---

FUG-0002: a later story that needs a new or changed Fugue export adds `crates/fugue-wasm/**` and `edge/packages/fugue/**` to its own `paths:` in its plan, and never wraps a core rule in TS. This includes reshaping the provisional rows (`textMarkdown`, `sorterSchema`).
