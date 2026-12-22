---
id: FU-857
status: "done (REP-0010, PR 1)"
release: REP-0010
---

REP-0007 (PR 3) binds Repertoire to Cadence on staging, and `repertoire:read` is a chat Scope (D-345), so staging's public chat may call `repertoire.themes`, `repertoire.search` and `repertoire.read`. `edge/workers/overture/src/domain/chat/phrases.ts` has no phrase for them, so the chat page shows "Used a tool" for each.

Add a phrase for each of the three reading Tools (and a test that every Public Tool the chat may call has one) before REP-0010 opens Repertoire on production, where Visitors see the chat page.
