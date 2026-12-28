---
group: ""
---

### D-10 Public scope for any verified Visitor; private Scopes only for the Owner [DECIDED 2026-12-05]
Scopes are named `<motif>:<verb>` (e.g. `tonic:read`, `jobranker:read`, `jobranker:write`). `fermata_core::grantable_scopes(subject)` is the only place that decides what a Subject may be granted: the Public scope set for everyone, plus Private scopes when the Subject is the Owner. A client that asks for more gets the intersection, and the consent screen shows what will actually be granted.
*Proposed detail:* the scope naming above answers the architecture sketch's open question on scope names.
*Amended 2026-12-23 by D-429:* a third Reach, `Page`, for Scopes that only a call from a page of ours carries and no token ever holds (shared with D-463).
