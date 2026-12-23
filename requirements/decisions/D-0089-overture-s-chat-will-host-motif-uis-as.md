---
group: "2026-12-06 Overture"
---

### D-89 Overture's chat will host Motif UIs as an MCP Apps host [PROPOSED 2026-12-06; direction only; depends on the MUI epic]
Stephen likes Motifs rendering interactive UI inside the visitor's own client. When Motifs offer UIs as MCP Apps (`ui://` resources, the official extension), Overture's chat renders them the same way any MCP Apps host does: in a sandboxed iframe on a separate origin, talking to the page only through the extension's JSON-RPC over `postMessage`, framed by host chrome that names the Motif it came from. A UI's Tool calls go through `PublicChat` (D-82) and D-83's limits, only after a visitor's click, and only to Tools of the Motif that owns the UI. The details (sandbox origin, CSP for UI content, which UI actions are allowed) are OVT-0008's plan, against the extension's spec at that time.
*Why:* one rendering path for Motif UIs in every host, ours included, instead of a web page per Motif.
*Withdrawn 2026-12-23 by D-434 (PROPOSED):* on the website Overture draws everything itself, from Panels (D-381). OVT-0008 isn't built.
