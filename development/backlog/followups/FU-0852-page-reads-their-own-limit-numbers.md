---
id: FU-852
picked_up_by: "OVT-0011, before its PR 5 opens /pages* (its Owner step fits PR 5's bootstrap run)"
status: "done: this PR (D-442)"
---

CAD-0011, D-394: the page read has its own limit key (`grant:page`) but shares the per-Grant limit's configured numbers, which were sized for one client. All web traffic in one location counts on that one key, and past it Overture falls back to Copies. If OVT-0010's traffic reaches it, give pages a limit with numbers of their own (a binding, deploy config in each environment and an Owner step).

OVT-0011 PR 3a's code review (2026-12-23): each well-formed made-up slug under `/pages/` costs a count of this one key, so a flood pushes `/` to its Copy and then to the config home. So this comes before PR 5, which opens `/pages*`.
