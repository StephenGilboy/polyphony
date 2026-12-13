---
id: FU-225
picked_up_by: "FUG-0003"
status: "closed: FUG-0003 (the public `LatestItem` has no `generation` or `feed_revision`; `latest.schema.json` regenerated)"
---

From FUG-0013's code review: `LatestItem` (`public.rs`) serialises a Post feed item's `generation` and `feed_revision` into fugue.latest's public answer; give the public item its own shape without that internal state before readers come to rely on it (`schema/latest.schema.json` changes with it).
