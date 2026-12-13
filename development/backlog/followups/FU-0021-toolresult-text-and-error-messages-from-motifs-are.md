---
id: FU-021
picked_up_by: "CAD"
status: "open"
---

`ToolResult` text and error messages from Motifs are unbounded and unsanitised before they reach a model; the MCP spec says servers must sanitise tool outputs, so bound and sanitise them at the gateway. (The first half, `accept_manifest` calling `is_compatible_with`, was done by CTR-0004, PR #34.)
