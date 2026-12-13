---
group: "2026-12-06 principles"
---

### D-35 Stories at a trust boundary carry attacker scenarios [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
*Stephen's requirement:* security tests written as Given/When/Then from an attacker's point of view, to find edge cases that ordinary behaviour tests miss.
Every story whose `context` is Contract, Gateway, Access or Motif (or that touches CI or secrets) has a `security:` list in its frontmatter beside `acceptance:`. Each line is one attacker scenario: *Given* what the attacker has or controls, *When* they try something, *Then* what the system does instead. Each becomes a test, written first like any acceptance line (D-32), and lives in a `security` test group so the suite shows them together.
Writing them starts from `development/review/abuse-cases.md`, a catalogue of attack families to walk through for the story; the planner adds the ones that apply, and the implementer may add more (never remove). The backlog lint fails a boundary story with no `security:` list. The reviewer walks the catalogue against the diff and returns CHANGES for any family that applies but has no scenario.
*Why:* behaviour tests ask "does it do what we meant?"; attacker scenarios ask "what else can someone make it do?". Writing them in the same Given/When/Then form keeps them readable by the same people.
