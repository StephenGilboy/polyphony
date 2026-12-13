---
id: FU-011
picked_up_by: "A CTR story after CTR-0004 (or CTR-0004's plan), before TON-0002 if it fits"
status: "open: annotations done by CTR-0008 (all four MCP hints, Contract 0.2.0); `outputSchema` and `structuredContent` remain (FU-260)"
---

Counterpoint's ToolSpec and ToolResult lack three things the MCP spec (2026-07-28) offers and Tonic wants: Tool `annotations` (`readOnlyHint`, `openWorldHint`), an optional `outputSchema`, and `structuredContent` beside the text block. Add them in a minor contract version, with Cadence passing them through.
