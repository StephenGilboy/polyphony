---
group: "2026-12-13 Repertoire"
---

### D-343 The lessons library Motif is named Repertoire, in a new bounded context, Library [DECIDED 2026-12-13 by Stephen (name); mechanics PROPOSED; the Owner asked for a lessons library 2026-12-13; amends D-22, D-24 and D-31]
**What it is.** A Motif that holds lessons learned as a shared library. Agents working on the Owner's projects look Lessons up before they plan and propose what they learned when a story ends; any Visitor's agent can read what the Owner has published. It also has a **Reading room**: private Shelves where the Owner's agents keep working notes (Sketches) that are never published (D-348).
**Names.** Motif id `repertoire`, crates `repertoire-core` and `repertoire-wasm`, Worker `motif-repertoire`, epic REP. A new bounded context, **Library**, whose words are Lesson, Theme, Basis, Evidence, Supersede, Withdrawal, Proposal, Approval, Library framing, Shelf, Sketch and Reading room (`GLOSSARY.md`). Library is a boundary context (D-35): it holds text that other agents read before they act, so every Library story carries attacker scenarios. The backlog lint's context lists gain `Library`.
**Rust core (D-24).** The Lesson shape and its checks, the injection net and the shareable net (D-346, D-347), Supersede and Withdrawal rules, Proposal states, caps, the Library framing and search ranking inputs are pure functions in `repertoire-core`. The Worker reads, calls them and writes.
**First version, kept small.**
- Visitors read only: search, read and list Themes under a Public scope (D-345), seeing the Lessons whose Audience includes them (D-352). No Visitor writes, proposals or Shelves (FU-708, FU-709); joining a Group by Invite (`repertoire:join`, D-352) is the one write a Visitor makes, and it records only the Visitor's own membership.
- The Owner's agents keep Sketches and propose Lessons; only the Owner publishes, by approving the exact text (D-345, D-346).
- No web pages (FU-710); D1 full-text search, no embeddings (FU-711); no feed or cursor (FU-712).
- Repertoire keeps Visitor data only for Group and person Audiences (D-352): members' SubjectIds, labels and times, which Forget me reaches.
**Done for the first version:** on production, a Visitor's agent finds and reads the published Lessons its Audience allows with their Basis, Evidence and Supersede links, framed as records; the Owner's agents on at least two projects consult the library in their plans and propose Lessons after a story; the Owner approves or declines each from the Owner's own client; the seed Lessons are published after the shareable check; the poisoning eval set runs in the gate.
*Why the name:* a performer's repertoire is the body of pieces learned, practised and ready to draw on. It suggests practice rather than authority, which is the right signal for text that agents must treat as data (D-346), and it keeps the music theme (D-22).
*Alternatives considered:* **Canon** (a contrapuntal form that fits the theme, but "canon" also means the authoritative rule, the opposite of what a reader's agent should take from a Lesson); **Études** (studies, apt for learning by working through problems, but the accent makes identifiers and Tool names diverge from the Glossary word). Stephen chose Repertoire on 2026-12-13.
*Amended 2026-12-23 by D-411:* search also finds Lessons by meaning.
