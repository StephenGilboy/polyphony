---
id: FU-221
picked_up_by: "FUG-0012, and the OVT chat stories"
status: "open"
---

FU-171's click-only chat writes (`fugue.respond`, `fugue.react`, `fugue.vote`) also carry Overture's keyed IP hash (43-character base64url, IPv6 by /64, D-83), since Fugue never sees the visitor's IP and its per-IP limits need it (FUG-0013 drift 8).
