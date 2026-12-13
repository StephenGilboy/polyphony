---
id: FU-550
picked_up_by: "After FER-0003 (Fermata's `oauth/` paths)"
status: "open"
---

CAD-0003 (D-291): Cadence trusts Fermata's library to bind a token to Cadence's own MCP URL (1.4.2 compares the stored audience to the sole configured resource), guarded only by the repo test that `CADENCE_ISSUER` and `FERMATA_RESOURCE` hold the one `{{mcp-url}}` placeholder. Have the TokenAuthority answer carry the token's `resource`, and Cadence compare it to `CADENCE_ISSUER` byte for byte.
