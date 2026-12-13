---
group: "2026-12-06 Overture"
---

### D-81 Agents can discover the server: MCP Server Card and AI Catalog [PROPOSED 2026-12-06]
Overture serves `/.well-known/ai-catalog.json` linking Polyphony's MCP Server Card (SEP-2127, Final, Extensions Track). The card describes the remote endpoint, supported protocol versions, name, description, repository and website, and **lists no Tools**, as the extension requires: what a client sees depends on its Scopes and is only ever learned live from `tools/list`. Where the card is hosted (the extension recommends `<MCP URL>/server-card`, which is Cadence's path) is settled by OVT-0002's plan against the extension's current discovery document; if Cadence serves it, it is static JSON built from config, with no access decision in it. Both documents carry public metadata only, open CORS, cache headers and a rate limit.
*Why:* clients and registries are starting to configure themselves from cards; being discoverable is part of "agents are first class". Leaving Tools out keeps the card from becoming a second, stale source of truth about access.
