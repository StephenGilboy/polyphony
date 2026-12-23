---
group: "2026-12-23 A Library that builds on itself"
---

### D-412 The Librarian runs inside Repertoire, reads public Lessons and only proposes [DECIDED 2026-12-23 by Stephen (a Librarian, after search by meaning; its text must be plain and readable); mechanics PROPOSED; written by REP-0016; amends D-344 (three optional fields), applies D-38, D-345, D-346, D-352, D-387]
- **What it does.** On a schedule it reads published Lessons, groups those on one subject, and writes a **combined Lesson**: what each one saw, what they show together, what to do next time, what speaks for and against it, and any conflict between them. Each is an open Proposal; the Owner approves or declines it like any other.
- **Where it runs.** In Repertoire's Worker, with a model on Workers AI that has no Tools and answers in a closed shape. It holds no Grant. Its spending goes through the shared client (OPS-0008), under its own caller name.
- **What it reads.** Public Lessons only, chosen by code. Asking a model to name its sources can't prove what it read, so the rule is about what it is given.
- **Audience is checked at Approval and at widening.** A combined Lesson wider than a source is refused then. If a source is narrowed or withdrawn later, a published combined Lesson stays as it is until the Owner acts, and may repeat what was hidden; the answer says so and names every combined Lesson and open Proposal that drew on it. The security flag carries over from a source.
- **The model writes text and nothing else.** Code sets every other field, with no Supersede link and Basis `judgement`. Combined Lessons are never combined again.
- **Plain words.** Short sentences and everyday words, with no internal names or numbers unless explained. A code check refuses the obvious slips, and the Owner reads the first drafts before the schedule is turned on.
*Why:* each reader otherwise starts again from single incidents, and the weakest reader, the public chat's small model, is the one least able to see a pattern.
*Alternatives:* an agent of the Owner's with an Agent Grant, as FU-718 imagined (a stronger writer, but a Grant to hold, a session that reads other things, and spending outside the ceiling; the route to take if no Workers AI model writes well enough); Repertoire writing an answer for each question (text nobody approved, under the Owner's name).
