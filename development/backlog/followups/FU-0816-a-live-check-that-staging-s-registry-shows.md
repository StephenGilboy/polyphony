---
id: FU-816
picked_up_by: "CAD-0008 or OPS-0003"
status: "open"
---

CAD-0006 (plan, filed as FU-575 in the plan but never written as a file): nothing yet checks the registry on a deployed environment. Once Cadence's `cadence.motifs` Tool exists (CAD-0008), add a live check to staging's checks that the registry shows Echo Online within a few minutes of a deploy (the Cron Trigger runs each minute, CAD-0006 PR 3), and that its snapshot version moves.
