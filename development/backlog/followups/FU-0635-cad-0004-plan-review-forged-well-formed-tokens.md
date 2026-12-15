---
id: FU-635
picked_up_by: "Before the first production deploy of Cadence"
status: "done"
---

CAD-0004 plan review: forged, well-formed tokens reach Fermata unlimited (one RPC and a KV miss each). Weigh a zone rate-limiting rule in OpenTofu, which stops the request itself, against D-83's keyed hash; if keyed by network, reuse D-268's grouping (IPv6 /56, IPv4 /24, HMAC like `SIGN_IN_LINK_KEY`) or say why not. Done by `fix(FU-635)` (D-365): the Owner chose a zone rate limiting rule on `/mcp`, per address, declared by the production root; D-268's network grouping isn't available to a free-plan rule, which counts by address only.
