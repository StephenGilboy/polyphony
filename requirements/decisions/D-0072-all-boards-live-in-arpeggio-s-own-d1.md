---
group: "2026-12-06 Arpeggio"
---

### D-72 All Boards live in Arpeggio's own D1; writes and private reads are Private scopes; the code is public and the data never is [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED; applies D-06, D-10, O1]
`arpeggio:read_private` and `arpeggio:write` are Private scopes. With them the Owner's client sees his private Boards and Option notes, and creates, edits, scores, publishes and unpublishes Boards. Every Board row is keyed by the owning SubjectId from verified claims, and Arpeggio also holds the Owner's SubjectId as a secret: any other Subject is refused writes and private reads even if its claims somehow carry those Scopes, and only the Owner's public Boards are listed. What any Board holds is entered through the Tools in production and never appears in the repo, its fixtures, its examples or its logs. Staging holds synthetic Boards only. Production's database is created empty by OpenTofu (D-47).
*Why:* only the data is private; the Tools and rules are part of the showcase. One public Motif with Private scopes is the shape O1 already describes, and it needs no second repo or release pipeline (OQ-06).
*Alternatives:* private Boards in a separate private Motif repo depending on a pinned `arpeggio-core` (more isolation for code that isn't secret, two stores to keep in step, and it waits on OQ-06); a spreadsheet kept outside Polyphony (no Private scope to show).
