---
id: FU-727
picked_up_by: "Its own fix PR, before CAD-0005 (Dec 14 security audit)"
status: "closed"
---

Dec 14 security audit: `/oauth/register`, `/oauth/token` and `/oauth/authorize` had no rate limit, and threat model B20 claimed Cloudflare rules that `infra/` never declared. Limit each per endpoint and network with a Rate Limiting binding filled from deploy config, as Cadence's `GRANT_LIMIT` is (D-327), and correct B20. Closed by `fix(FU-727)` (D-359). FU-475's measuring and FU-635 (Cadence's forged tokens) stay open.
