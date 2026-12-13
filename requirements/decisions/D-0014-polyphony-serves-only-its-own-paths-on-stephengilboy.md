---
group: ""
---

### D-14 Polyphony serves only its own paths on stephengilboy.com [DECIDED 2026-12-06]
Workers routes give each Worker its paths: Cadence `stephengilboy.com/mcp*` and its protected-resource metadata, Fermata `/oauth/*` and its `.well-known` metadata, Overture `/connect*` and `/chat*`. Everything else on the host is outside this repo's concern. Whether Cloudflare's route precedence allows this is checked in INFRA-0001 before anything depends on it (OQ-08).
*Why:* the MCP URL is the token audience, so it must be fixed early; the repo owns no more of the host than it needs.
