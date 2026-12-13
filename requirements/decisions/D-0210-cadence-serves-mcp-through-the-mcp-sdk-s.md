---
group: "2026-12-08 The Subject pepper"
---

### D-210 Cadence serves MCP through the MCP SDK's own handler, not the `agents` package [PROPOSED 2026-12-09; written by CAD-0002 (Q-1, plan review round 1); amends D-24's "built on Cloudflare's MCP and OAuth libraries" for Cadence's MCP half only; the OAuth half (the Workers OAuth Provider) is unchanged]
- Cadence serves MCP with `createMcpHandler` from `@modelcontextprotocol/server` (the 2026-07-28 revision, with the SDK's stateless fallback for 2025-era clients), building a fresh server per request from the Tools Counterpoint lets the token see. It does not depend on `agents`.
- The SDK is pinned exactly (D-16), and a version bump is its own reviewed change.
*Why:* `@modelcontextprotocol/server` 2.x exports the same web-standard handler `agents` wraps, with 3 packages in the tree instead of about 100, and no Durable Object or session machinery Cadence doesn't use; `agents` also peer-pins the SDK exactly, so Cadence would move only when it does.
*Alternative:* `agents` 0.35.1's `createMcpHandler`, which needs no decision and brings 98 more packages, unused at runtime.
