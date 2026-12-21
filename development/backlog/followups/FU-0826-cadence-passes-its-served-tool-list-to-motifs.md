---
id: FU-826
picked_up_by: "A CAD story after CAD-0012"
status: "open"
---

Cadence passes its served Tool list (every `motif.tool` it serves) to Motifs, so Repertoire's injection net refuses a Proposal naming any Tool, not only Repertoire's own. REP-0005 PR 2a's `import` passes Repertoire's own manifest names as `tool_names` (the package README says the list is Cadence's full served list); the generic `<word>.<word>(` and `mcp__` rules still apply to every name. REP-0004's agent `propose` needs this before it ships.
