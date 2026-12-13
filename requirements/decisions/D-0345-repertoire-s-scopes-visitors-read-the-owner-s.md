---
group: "2026-12-13 Repertoire"
---

### D-345 Repertoire's Scopes: Visitors read, the Owner's agents propose, only the Owner publishes [PROPOSED 2026-12-13; applies D-10, D-34, D-38, D-115's model; Agent Grant awaits the Owner]

| Scope | Reach | Effect | Tools |
| --- | --- | --- | --- |
| `repertoire:read` | Public | read | `repertoire.search` (words, optional Themes), `repertoire.read` (a Lesson id), `repertoire.themes`. In the chat model Scope set: it only reads published Lessons. |
| `repertoire:shelf` | Private | write | `repertoire.shelves`, `repertoire.sketch_add`, `repertoire.sketches`, `repertoire.sketch`, `repertoire.sketch_delete` (D-348) |
| `repertoire:propose` | Private | write | `repertoire.propose` (a full Lesson, optionally from a Sketch), `repertoire.my_proposals` (Proposals made through the calling Grant, with their state) |
| `repertoire:curate` | Private | write | `repertoire.proposals`, `repertoire.proposal`, `repertoire.approve`, `repertoire.decline`, `repertoire.withdraw`, `repertoire.import` |

- **Nothing public without the Owner (D-115's model).** A Proposal becomes a Lesson only through `repertoire.approve`, which takes Proposal references and asks the Owner to confirm the exact text shown, at most ten Proposals per confirmation, through MCP elicitation (as D-92 and D-112's Notes). A client that can't show the confirmation can't approve: the Tool refuses rather than publishing unconfirmed. The approval records the text's hash, and what is published must match it. A Supersede link is part of the approved text.
- **The Agent Grant.** The Owner's agents connect with an ordinary Owner Grant that asks only for `repertoire:read repertoire:shelf repertoire:propose`. D-34 holds: it is released once with the Owner's TOTP code and lasts the Owner Grant lifetime (OQ-03). `repertoire:curate` is never in an Agent Grant, so an agent can't publish, withdraw or import; that needs the Owner's own client. No new Subject kind and no change to D-10. How an agent session holds the Grant is REP-0008's spike.
- **Lists show no proposed text.** `repertoire.proposals` lists only the Proposal reference, Themes, Basis, Source label, the proposing client's name and any net warnings: not even the title, which is agent-written text. The full text is in `repertoire.proposal`, in an app-only view where the host supports MCP Apps (D-63, D-96's rule). Every curate write names its target explicitly; stored text is always data. Where a host has no app-only views, the Owner's model sees the full text; the threat model records that as a proposed accepted risk like D-96's.
- **Decline reasons** are a closed set: `not_a_lesson`, `duplicate`, `not_shareable`, `wrong`, `not_now`.
- **Security changes need a person's tick.** A Proposal flagged as touching a security control (D-346) can be approved only when the Owner ticks a separate "I have checked this security advice" box in the confirmation form itself, which a person makes, not a Tool argument a model could fill. A proposer may attach a reviewer's note (`review_note`, plain text up to 600 characters, both nets); the process asks for one on flagged Proposals (D-346), and the view shows it beside the flag.
- **Client names are not trusted text.** A client's name comes from its registration, which anyone can choose. Wherever Repertoire shows it (Proposal lists, Sketches), it is capped at 60 characters and put through the closed-text rules and the injection net; one that fails is shown as the client id instead.
- **Defence in depth.** Besides the Scope claims, the Worker checks the Owner's SubjectId before any Private Tool (D-72, D-96's pattern), and writes `approve`, `decline`, `withdraw` and `import` to its Audit log.
- **Caps** (numbers in config, D-06): Proposals per Grant per day, open Proposals in total, Shelves, Sketches per Shelf, bytes per Shelf. Past a cap the Tool refuses; nothing queues.
*Why:* readers get the whole published library; the only path to public text runs through the Owner's second factor and the Owner's own reading of the exact words.
*Alternatives:* a separate agent Subject kind with its own grantable Scopes (cleaner, but a change to Fermata and D-10 for one Motif; FU-713 if a second Motif wants it); Visitors' agents proposing in v1 (the largest poisoning and moderation surface, for a library that has no readers yet; FU-708); auto-publish after a reviewer agent approves (puts words under the Owner's name without the Owner).
