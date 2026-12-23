---
group: "2026-12-06 Motif registry and Motif UIs"
---

### D-62 Agents are first class; Motifs present interactive UIs inside the chat client as MCP Apps [principle DECIDED 2026-12-06 by Stephen; MCP Apps as the mechanism PROPOSED]
*Stephen's principle, in his words:* "instead of normal website it let's a person get the information in the way that's helpful to them. It could still have a web interface if necessary but Agents are first class."
- A Motif may give a Tool an interactive view using the MCP Apps extension (`io.modelcontextprotocol/ui`, spec 2026-01-26): the Tool's `_meta.ui.resourceUri` names a `ui://` resource with MIME type `text/html;profile=mcp-app`, and the host renders it in a sandboxed iframe and relays the view's `tools/call` requests back through the same connection.
- **Agents first.** Every Tool with a view returns complete text content too, enough for an agent or a host without MCP Apps to answer the same question. The view is a better way to look at the same data, never the only way.
- **Through Cadence, like Tools.** A Motif still has no public URL (D-02). Cadence advertises the extension, passes `_meta.ui` through on Tools, and answers `resources/read` for `ui://<motif>/<view>` by routing on the Motif id, with signed claims (D-04), to a new Motif RPC that returns the resource. A caller may read a view only if it may see a Tool that names it. Views are left out of `resources/list` (the spec allows it).
- **Web pages only when needed.** A Motif gets an Overture page only when something can't be done in a chat client, by its own story and decision. Overture's chat rendering Motif views as an MCP Apps host is Overture's to plan.
- Counterpoint's contract grows a minor version for this (CTR-0008), alongside FU-011's annotations, output schema and structured content if they haven't landed yet.
*Why:* it matches how visitors and their agents already work, it keeps every Motif private behind Cadence, and the sandboxed-iframe model is the host's to enforce.
*Amended 2026-12-23 by D-434:* no Motif has a view yet, and the stories that serve them are parked until one has a good reason for it. Overture's chat won't render Motif views and OVT-0008 is withdrawn (PROPOSED there).
