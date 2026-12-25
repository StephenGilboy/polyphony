---
id: FU-1030
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Count a model call whose usage figures don't fit together at its reservation. A usage report counts only when it gives the prompt, the completion and the total, each a whole number of 1 or more, and the first two add up to the third; then the call is counted at the total. Any other report counts as no report, so the call's whole reservation is kept (OVT-0005, security 23; FU-1029). The rule is `usageOf` in `edge/workers/overture/src/domain/chat/loop.ts`, for the daily cap and the turn's log line alike.
