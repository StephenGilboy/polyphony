---
id: FU-382
picked_up_by: "CAD-0006 and CAD-0007"
status: "done (CAD-0007: calls go through `checkCall`, the listing through `visibleToolsAvailable`)"
---

CAD-0002: Cadence computes claims with `claimsForCall` because there is no registry yet; move the call path to `checkCall` (Lockdown, the registry snapshot and the isolate's breakers) and the listing to `visibleToolsAvailable`.
