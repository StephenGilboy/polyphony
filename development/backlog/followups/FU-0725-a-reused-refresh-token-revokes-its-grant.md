---
id: FU-725
picked_up_by: "Its own fix PR, before CAD-0005 (Dec 14 security audit)"
status: "open"
---

Dec 14 security audit: `@cloudflare/workers-oauth-provider` 1.4.2 keeps the previous refresh token valid after a rotation and never detects reuse (OWASP ASVS 5 10.4.5, OAuth 2.1 and RFC 9700 4.14.2). In Fermata's `/oauth/token` wrapper (`edge/workers/fermata/src/shell/oauth/token.ts`), a `refresh_token` grant whose token is the Grant's previous one, once the current one has been used, revokes the Grant and writes its Audit end entry, so a stolen refresh token used after the real client is refused and ends the Grant for both.
