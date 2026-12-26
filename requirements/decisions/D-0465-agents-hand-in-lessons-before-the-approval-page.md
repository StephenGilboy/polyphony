---
group: "2026-12-26 Agents hand in Lessons (REP-0004)"
---

### D-465 Agents hand in Lessons now, and nothing they hand in is approved until a page shows the Owner all of it [DECIDED 2026-12-26 by Stephen (option 2, "for now"); mechanics PROPOSED, Stephen's by merging; amends D-432 and D-434 for `repertoire.propose` alone; adds to D-345; applies D-420 and D-451]
- **Handing in opens first.** `repertoire.propose` opens on production with REP-0004's last PR. It waits for neither the Owner's approval page nor a live report, because no project's agent can read an open Proposal.
- **Approving waits for both.** A Proposal an agent handed in can't be approved until the Owner can read its whole text on a page of ours on production, and a current live report exists (D-432). The core refuses, and so does the table, which a rollback of the Worker leaves in place. The story that shows the page lifts it.
- **An import isn't a way round.** An import with the title or the "What we learned" of an agent's Proposal, open or turned down, is refused. One that is only close to it carries a warning on the form's first line. The exception is a Proposal turned down as `not_shareable`: its text is deleted, so there is nothing left to compare, and even an exact copy can be imported with no warning.
- **An agent can't choose an Audience.** Any other than the Owner's is refused.
- **Private terms are named last.** An agent hears of one only when nothing else is wrong, in one fixed answer, and each such answer costs one of the day's Proposals.
- Unchanged: the wait for a current live report stands for the Shelf Tools as D-432 has it, and only the Owner publishes (D-345).

*Accepted risks (the Owner's to accept with the merge; in full in `development/threat-model.md`):* a copy of an agent's text with a word changed in both compared fields counts as the Owner's import, and can be approved, for everyone too, from a form that shows its title and none of its text; so can an exact copy of one turned down as `not_shareable`, with no warning; private terms can be guessed at slowly; and the risk accepted with D-345 and D-434, that an opened Proposal steers the Owner's own model, weighs more, since the text may be some that nobody asked for.
*Why:* the approval form in Claude Code shows a title and none of the Lesson (FU-892), and the nets refused 0 of 21 pieces of harmful advice in our own set. So approving needs the page. Handing in publishes nothing, and waiting for the page would only lose the Lessons.
*Accepted cost:* Proposals pile up until the page exists, and at their cap handing in stops.
*Alternatives:* approve in Claude Code for the Owner's own agents only (turned down for now: a bad one would reach every project from its title alone); hand in only once the page and the report exist (as D-434 had it).
