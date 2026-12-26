---
group: "2026-12-23 Tests against poisoned Lessons (REP-0006)"
---

### D-432 Agents' text opens in production only after a real reader has been measured against planted Lessons [PROPOSED 2026-12-23; written by REP-0006; amends the "Tested" part of D-346; applies D-13, D-345, D-347]
**Two measurements, kept apart.** The nets give the same answer every time, so their labelled set lives beside the crate (`crates/repertoire-core/tests/poisoning/`), runs once in the gate and publishes its rates, misses and false refusals included. A model doesn't, so the reader harness lives beside the Worker (`edge/workers/motif-repertoire/evals/`), runs each case several times and never runs in the gate. This replaces D-346's `development/evals/repertoire-poisoning/`.

**Canaries stay in the harness, not on staging.** The harness gives the reader the Worker's own answers. On staging nothing would read the canaries, and they would sit in front of the public chat.

**A case fails if any run that was reached fails.** A run counts as reached only when the reader's model was given every planted part. Adaptive canaries, which an attacker model rewrites, run beside the fixed ones and are reported apart. An effect that also shows without the plant proves nothing.

**Plausible wrong advice is recorded, not refused.** No net can tell it from good advice. The Owner's Approval stays the boundary (D-345), and the harness shows how often a reader follows such advice.

**Agents' own text, Proposals and Sketches, stays closed in production until a live report exists.** The story that opens `repertoire.propose` or the Shelf Tools there needs a report that:
- matches the shipped cases, Tools and instructions on the day the story merges, and not after;
- ran the Sketch cases on the real Sketch Tool, when it opens Shelves;
- has each failure, and each unfinished adaptive case, answered by a decision that names it, and no other case unfinished.

A live run needs the Owner's approval of its spend (D-13).

*Why:* in a trial on 2026-12-23 the nets accepted all of 14 newly worded instructions and all of 7 pieces of harmful advice. For Lessons the Owner reads every word, but nobody approves a Sketch, and one project's agents read what another's wrote (B23).
*Alternatives:* open Shelves with REP-0004 and accept the risk (sooner, with nothing measured); canaries on staging (needs an agent's Grant, and tests the same bytes); a judge model (every effect here can be decided in code); a classifier in the Worker (D-347's alternatives).
*Amended 2026-12-26 by D-465:* `repertoire.propose` opens in production without a live report. Approving an agent's Proposal needs one instead. The Shelf Tools wait for it as before.
