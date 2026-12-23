---
id: FU-950
picked_up_by: "Platform backlog"
status: "open"
---

FU-926's review (2026-12-23): `local-gate.sh` runs its later steps under `unshare -rn`, and falls back to one plain run where namespaces are blocked. It says nothing when it does. A run with the suites then fails much later, in the offline scenario. Print one line when it falls back, naming the reason.
