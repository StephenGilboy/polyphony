---
id: FU-152
picked_up_by: "CAD-0002, CAD-0010, the Fermata stories, OVT-0007, ANT-0008, ARP-0005, FUG-0011"
status: "open: CAD-0002 (PR #74) did Cadence: `verifyAccessAssertion` (Counterpoint's rules, Web Crypto RS256), the team's certs fetched and cached, refused with 403 before any Tool is listed, the assertion and `CF-Access-Client-*` never logged or forwarded; the deploy fills `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` from staging's state. FER-0014 did Fermata, with the gate now shared (`@polyphony/access-gate`), and FU-903 is Overture's. Mapping on `common_name` is CAD-0010's; the other Workers remain"
---

Each staging Worker verifies `Cf-Access-Jwt-Assertion` (RS256, `iss` = `access_team_domain`, `aud` contains `access_aud`, `exp`/`nbf`) or uses `ctx.access` within its documented limits, refuses otherwise, never logs or forwards the JWT or the `CF-Access-Client-*` headers, and is tested with forged, expired and wrong-audience tokens (the probe's `worker/jwt.mjs` is a reference, not a library). Any identity mapping (CAD-0010) keys on the service token's client id (the JWT's `common_name`), never on its tags.
