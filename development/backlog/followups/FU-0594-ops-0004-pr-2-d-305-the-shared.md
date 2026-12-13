---
id: FU-594
picked_up_by: "OPS-0004 PR 4 or the next story that changes a Motif's reasons"
status: "open"
---

OPS-0004 PR 2 (D-305): the shared logger checks a `reason` by shape (code words joined by `:`), because each Motif types its reasons as `string` built from Counterpoint's, fugue-core's and Tonic's parser codes. Type each Motif's reasons as closed unions, then let the logger take a per-Worker reason type so a free string where a reason is due fails to compile.
