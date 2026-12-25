---
group: "2026-12-13 Repertoire"
---

### D-348 The Reading room: private Shelves of Sketches, never published [PROPOSED 2026-12-13; the Owner asked for a private shelf 2026-12-13]
- A **Shelf** is a named private place for one project's working notes. The Owner's agents create it by name (`[a-z0-9-]`, at most 40 characters); every Shelf belongs to the Owner, and any Grant with `repertoire:shelf` reads and writes all of them, because comparing projects' notes is the point.
- A **Sketch** is one working note on a Shelf: a title, plain text up to 4 KiB, optional Themes, when it was written and the client name of the Grant that wrote it. Sketches are never public: no Public Tool, search, page or feed returns them.
- A Sketch can become a Proposal (`repertoire.propose` with the Sketch's reference). The Proposal runs every check a fresh one does; the Sketch stays private and unchanged.
- The injection net and the shareable net run on Sketches too (D-346, D-347): Sketches are read back into agents, and a leaked Agent Grant reads every Shelf.
- Sketches expire after a period in config (default 180 days since last read), so the room stays a working desk and doesn't become a second memory that rots. An agent or the Owner may delete one at any time.
*Why:* a project's agents already keep memory in that project; what the Reading room adds is notes that other projects' agents can read, and a staging ground for Proposals. It is deliberately not a general memory store, and v1 has no Visitor Shelves (FU-709).
*Alternatives:* no Reading room in v1, proposals only (simpler, but loses the cross-project notes the Owner asked for); Shelves bound to one project's Grant (needs Scopes with parameters, which Counterpoint doesn't have and D-10's exact Scopes rule out).
*Amended 2026-12-24 by D-451:* the 180 days are a constant in code.
