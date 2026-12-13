---
group: "2026-12-06 Overture"
---

### D-83 Chat sessions, limits and the cap [PROPOSED 2026-12-06; applies D-29, D-38, OQ-05]
- **Session.** A visitor passes Turnstile once per chat session. Overture then sets a `__Host-overture-chat` cookie (HttpOnly, Secure, SameSite=Strict, `Path=/`, as the `__Host-` prefix requires) holding an HMAC-signed session id and expiry; the key is a Worker secret. Fermata and Cadence ignore it. Turnstile's Siteverify answer must be a success for this environment's hostname and the chat's action, and each token is used once. The session lasts a short time set in config and is never renewed silently.
- **Every chat request** must carry the cookie, an `Origin` equal to the page's own, and `Content-Type: application/json`; anything else is refused before any model or Tool call.
- **Limits, all in config outside the repo (D-06):** requests per session and per client IP, keyed by a keyed hash with IPv6 grouped by /64 (Workers Rate Limiting binding); characters per message; turns of history accepted; Tool calls per turn; output tokens per answer. A request over any limit is refused or trimmed before the model runs.
- **Cap (D-29).** One Durable Object holds today's requests and tokens per model. Checking the cap and counting the request are one atomic call before the model runs; tokens are added afterwards on every path, including errors and a visitor closing the page mid-answer. If the counter can't be reached, the turn is refused.
- **Lockdown.** Each turn asks `PublicChat.status()` first; under Lockdown the turn ends there, before any model call.
- Chat responses carry `Cache-Control: no-store`. Refusals say so plainly and point to `/connect`.
*Why:* the chat is the only place anyone can make us spend without verifying an email; every limit sits before the paid call.
