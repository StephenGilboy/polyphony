---
id: FU-1059
picked_up_by: "Its own fix PR (a gate script, so the full gate)"
status: "done: this PR"
---

`merge/reviews.test.sh` is one unit of the gate's `suites` step and now holds 59 scenarios. In a full local gate on 4 cores it was stopped at the unit's 1,200 second limit (FUG-0018 PR 1, 2026-12-27) with nothing failing before that. The same 59 scenarios passed when split over three processes, in 355, 396 and 399 seconds. A full gate that can't finish makes every change to a lockfile or `package.json` run it by hand. Run its scenarios as separate units, as `gate/gate.test.sh` already does. Don't raise the limit or drop a scenario.
