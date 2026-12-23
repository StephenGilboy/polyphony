---
id: FU-780
picked_up_by: "A PLAT fix PR"
status: "done, a `status:` field in the story and a Done column"
---

Dec 19 architecture review: the backlog can't say what's done. `readiness.md` lists merged stories as if open (PLAT-0001 "now"), and still prints OQ-03 (answered by D-358) and OQ-14 (answered in `open-questions.md`) as open, because `blocked_by_oq` isn't cleared when a question is answered. Fresh sessions spend tokens re-deriving state from PR history. Fix: `backlog-lint.py` treats an OQ with an answer row as resolved, and the readiness table gains a Done column (from `pr-notes/<ID>.md`, or a `status:` field the merge sets).
