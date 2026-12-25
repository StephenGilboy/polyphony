---
id: FU-1015
release: FUG-0015
status: "open"
---

Fugue's check for display names that look like the Owner's (`crates/fugue-core`, changed in FU-1005) refuses a few honest names by chance. A reader who has one is told to pick another name, which is a poor welcome. Review round 3 of FU-1005 found that these can be told apart (item 3 in `development/backlog/pr-notes/FU-1005.md`).

It matters once readers can send Responses in production, so it is tied to FUG-0015.

Done when those honest names are accepted, every name in the tests that is refused today is still refused, and the tests hold examples of both.
