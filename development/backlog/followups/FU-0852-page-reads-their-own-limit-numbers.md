---
id: FU-852
picked_up_by: "OVT-0010 or after it, once page traffic can be seen"
status: "open"
---

CAD-0011, D-394: the page read has its own limit key (`grant:page`) but shares the per-Grant limit's configured numbers, which were sized for one client. All web traffic in one location counts on that one key, and past it Overture falls back to Copies. If OVT-0010's traffic reaches it, give pages a limit with numbers of their own (a binding, deploy config in each environment and an Owner step).
