---
id: FU-915
picked_up_by: "FU-921"
status: "done (FU-921: the legal pages are listed, and D-425 makes any rule pinned only by path fail)"
---

FU-909: the zone check's list of exact paths (`ROUTE_EXACT` in `development/scripts/infra/lib/zone-assert.mjs`) lacks `/privacy`, `/privacy.md`, `/terms` and `/terms.md`, which D-260 says OVT-0009 adds there. A zone rule pinned to one of them passes the check. Add them, with a test that every exact row of the route table is in the list.
