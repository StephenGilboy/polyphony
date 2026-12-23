---
id: FU-945
picked_up_by: "Its own fix PR, before the first new page goes live (OVT-0002, OVT-0004, FUG-0010, ACC-0005)"
status: "open"
---

FU-921's code review (round 1, note 1): since the catch-all route (D-425) the route table no longer keeps a staging-only page off production, and the only check that follows the table, `routes.production-overture-outside-exact`, runs after the production deploy, when the page is already public. `edge/workers/overture/test/env/production.test.ts` runs in the gate but holds a list written by hand. Make the gate ask production's Overture for every row of `ROUTE_TABLE` that production doesn't route and need a 404, and fail when Overture owns a path that no row names, since that page would be served on both hosts with no check asking for it.
