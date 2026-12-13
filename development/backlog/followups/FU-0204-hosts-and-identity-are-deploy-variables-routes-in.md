---
id: FU-204
picked_up_by: "INFRA-0003, INFRA-0004, INFRA-0005, CTR-0002"
status: "open (the infra and spike parts: done by PLAT-0006, PR #45, which takes OpenTofu's hosts from the deploy config and makes the route spike's zone required; the Worker parts were INFRA-0003's)"
---

Hosts and identity are deploy variables: routes in `wrangler.jsonc` are placeholders filled at deploy (like D-94's `destination_address`); the Access policy's Owner identity (INFRA-0005), the Fermata sender address (OQ-04) and the token issuer (CTR-0002) come from config; the spike's default zone and workflow host are parameters; INFRA-0003's config check refuses a deploy missing any required identity value (D-104).
