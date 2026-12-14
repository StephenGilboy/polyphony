---
id: FU-725
picked_up_by: "Its own fix PR, before CAD-0005 (Dec 14 security audit)"
status: "closed"
---

Dec 14 security audit: `@cloudflare/workers-oauth-provider` 1.4.2 keeps the previous refresh token valid after a rotation and never detects reuse (OWASP ASVS 5 10.4.5, RFC 9700 4.14.2). In Fermata's `/oauth/token` wrapper, a refresh token a rotation retired that comes back from the Grant's own client revokes the Grant and writes its end entry. Closed by `fix(FU-725)` (D-357).
