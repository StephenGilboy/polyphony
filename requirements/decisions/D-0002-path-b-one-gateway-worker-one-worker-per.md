---
group: ""
---

### D-02 Path B: one gateway Worker, one Worker per Motif, joined by service bindings [DECIDED 2026-12-05]
Cadence is the only public MCP endpoint. Each Motif is its own Worker with no public route, its own storage, its own secrets and its own deploy. Cadence reaches Motifs over service bindings using RPC (`WorkerEntrypoint`).
*Why:* each Motif's blast radius is its own; adding a Motif doesn't change Cadence's code; and the shape is what scales. Alternatives considered on Dec 5: one Worker with modules (simpler, but one compromise reaches everything), and separate public MCP servers per Motif (no single connection point).
