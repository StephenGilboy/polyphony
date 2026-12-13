---
group: "2026-12-06 Tonic"
---

### D-49 Tonic returns Stephen's published words as data and generates nothing [PROPOSED 2026-12-06; applies D-38]
- No model runs in Tonic. Each Tool returns a section of the current Profile document as plain data, serialised as JSON in one text content block with its version and as-of date. `structuredContent`, an `outputSchema` and `readOnlyHint` follow when Counterpoint carries them (FU-011).
- Every Tonic Tool is read-only, requires `tonic:read` (a Public scope), and takes at most small optional filters with closed input schemas.
- Tool names, descriptions and schemas are code, fixed per deploy. Publishing content never changes a Tool definition, so a client that reviewed Tonic's Tools sees the same Tools until the next reviewed deploy.
- Text in the document is plain: the validator rejects markup, control, zero-width and bidirectional-override characters, links that aren't https or that carry credentials, ports, IP or non-ASCII hosts, and anything over its size limit. Tonic validates again on every read and serves nothing that fails.
- Tonic's own words (Tool descriptions, errors, the fixed attribution in D-50) describe data and never address the reader's model with instructions (B6).
*Why:* an answer that is Stephen's own published text can't be wrong in a way a generated one can, costs nothing to serve, and gives injected text nothing to act through; the visitor's own model does the composing. Current MCP guidance (MCP Tools spec 2026-07-28; OWASP MCP Security Cheat Sheet, read 2026-12-06) treats every Tool definition and result as an injection surface and asks for strict schemas, stable definitions and structured output; this follows it.
