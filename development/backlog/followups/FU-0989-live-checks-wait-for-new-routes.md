---
id: FU-989
picked_up_by: "Its own fix PR"
status: "done (fix PR: the live checks ask again while a new route spreads)"
---

The first production release with Overture's catch-all route (D-425) was live, but its run failed: the live checks began 2 seconds after the deploy, and 2 of 26 got the origin's 522 on some paths while others already answered. Four minutes later every path answered. Most likely the new route wasn't on all of Cloudflare's servers yet. The live checks now ask again, for a bounded time, when no Worker answers.
