---
id: FU-814
picked_up_by: "CAD-0007 PR 2 (done: no nudge, D-392; a newly bound Motif answers unknown Tool until its first probe, at most one cron period)"
status: "done"
---

CAD-0006 (plan drift 5, filed as FU-573 in the plan but never written as a file): a newly bound Motif, or the first pass after a deploy, reaches the registry only on the next one-minute Cron Trigger run (D-390), because no API runs a Worker's `scheduled()` on demand and an HTTP route for it is refused (CAD-0006 security line 8). Until CAD-0007 the registry gates nothing, so the minute costs nothing. When CAD-0007 puts the snapshot on the call path, decide whether a call naming a binding the snapshot doesn't hold should ask the registry for a probe of that one binding (a request-path nudge), or whether waiting up to a minute is fine.
