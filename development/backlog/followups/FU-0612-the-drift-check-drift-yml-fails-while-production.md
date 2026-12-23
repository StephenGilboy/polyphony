---
id: FU-612
picked_up_by: "OPS-0004"
status: "done by FU-912: a merged change waiting for the production approval is named and passes; a root whose state holds nothing still fails, since a lost state looks the same"
---

The drift check (drift.yml) fails while production and the shared root have never been applied: their resources all show as missing, so the check stays red until the first production deploy and would hide real drift in staging. Until then, report the never-applied roots apart and fail only on staging's drift and on roots that have been applied.
