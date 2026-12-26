---
id: FU-824
picked_up_by: "A CAD story after CAD-0012, before REP-0022"
status: "open"
---

Cadence passes the caller's client label (the OAuth client's registered name, as Fermata keeps it) to Motifs, so Repertoire's Proposals list can name the client that wrote each Proposal (REP-0005 acceptance; REP-0004's agent Proposals need it most). Until then REP-0005 stores the Grant id as the client and no client name.

Seen on production on 2026-12-22: the approval form and the import's answer named the client by its Grant id, 16 random characters, where the Owner expected "Claude Code". The form is working as built (`curation-context.ts` passes no name), but an id nobody recognises tells the Owner nothing about who wrote the text.

REP-0004 (D-465) doesn't wait for this: all the Owner's projects share one connection, so the name would be the same for each, and a Proposal says which Tool made it. Sketches name the client that wrote them, so REP-0022 does.

Recommendation: do it before REP-0022. A client picks its own registered name, so the name is a hint and never proof: show it with a short form of the Grant id, as "Claude Code (grant a1b2c3)", and keep every check on the Grant. Until then the form can say "your own import" for a Proposal the Owner imported, instead of the bare id.
