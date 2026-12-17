---
group: "2026-12-16 first production deploy (CAD-0005)"
---

### D-367 The MCP server name is deploy config per environment, never code [PROPOSED 2026-12-16; written by CAD-0005; records the Owner's choice of 2026-12-13]
- **The name.** Cadence's `serverInfo.name` comes from the deploy variable `POLYPHONY_MCP_SERVER_NAME` (placeholder `{{mcp-server-name}}`, Worker var `CADENCE_SERVER_NAME`), required in staging and production and checked by shape. Production's value is `stephen-gilboy` and staging's is `polyphony-staging`. Cadence refuses to start without it.
- **Different on purpose.** The two names differ so the Owner can never mistake staging for production in an MCP client (the client shows the server's name, for example `/stephen-gilboy ping`).
- **Where it lives.** Like every host-specific value, the names sit in GitHub environment variables, not in the repo (D-104). They are neither secrets nor the Owner's identity.
*Why:* the hard-coded name `cadence` told a client nothing about which site or environment it was talking to. The Owner chose the names on 2026-12-13.
*Alternatives:* the name in code per environment (rejected: it fixes a site-specific value in the repo); one name for both (rejected by the Owner: too easy to confuse).
