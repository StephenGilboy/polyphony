---
id: FU-1048
picked_up_by: "Its own fix PR, which Stephen merges (an owner path)"
status: "open"
---

`edge/packages/motif` checks every call to every Motif once KIT-0002 is done, so a mistake in it reaches all of them. `development/review/risk-paths.toml` lists `edge/packages/access-gate/*` and `crates/counterpoint/*` among the security paths, and this package not. Add `edge/packages/motif/*` there, so the review map puts it first.
