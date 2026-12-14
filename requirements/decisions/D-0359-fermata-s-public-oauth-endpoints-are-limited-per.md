---
group: "2026-12-14 Security audit launch gaps"
---

### D-359 Fermata's public OAuth endpoints are limited per network [PROPOSED 2026-12-14; written by FU-727 from the Dec 14 security audit; applies D-268's grouping; corrects threat model B20]
- `/oauth/register`, `/oauth/token` and `/oauth/authorize` each count every request against the Rate Limiting binding `OAUTH_NETWORK_LIMIT`, per endpoint and per network: D-268's grouping (IPv4 /24, an IPv4-mapped address in its /24, IPv6 /56, a missing or malformed address in one shared group). The key sent to the binding is the bucket's keyed hash (HMAC-SHA-256 under `SIGN_IN_LINK_KEY`), so neither the address nor its group reaches the binding or a log.
- The check runs in Fermata's fetch handler before the library or any read, fetch or write, in its own function, so a Lockdown check (FER-0009) can sit beside it.
- Over the limit: 429, `{"error":"rate_limited"}`, `Retry-After: 60` (the binding's longest period, fixed, so it says nothing about the configured numbers). A missing binding or key, a throw or an odd answer: 503. The limit never fails open.
- The numbers are deploy config (D-06): `POLYPHONY_FERMATA_OAUTH_LIMIT`, `{"limit":<n>,"period":<10 or 60>}`, filled into the binding by the deploy like Cadence's `GRANT_LIMIT` (D-327). Staging's variable now; production's with CAD-0005.
- The metadata, Sign-in links, the Grants page and the Owner code page are not counted here: the sign-in and Grants link forms have D-268's limits, and the rest write nothing a flood could grow.
*Why:* the Dec 14 security audit found the three endpoints unlimited: dynamic client registration writes to KV with no authentication, authorize fetches Client ID Metadata Documents, and token runs the library's KV work, all per request. Threat model B20 claimed Cloudflare rate-limiting rules that `infra/` never declared. Per endpoint so a flood of registrations can't stop token refreshes from the same network.
*Alternatives:* a zone rate-limiting rule in OpenTofu (stops a request before the Worker, but the free plan allows one rule, it counts raw addresses, and its numbers would sit in state); one shared count for all three endpoints (a registration flood would block token refreshes); reusing the sign-in limit's numbers (its traffic is people asking for links, not clients refreshing).
