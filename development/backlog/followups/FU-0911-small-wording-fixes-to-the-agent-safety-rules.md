---
id: FU-911
status: "open"
---

Three small wording fixes from the code review of FU-844 and FU-845 (round 2, none blocking). 1 and 3 are done, with FU-1052. 2 is open, and it loosens a rule, so it needs Stephen's yes to it by name:

1. `development/review/reviewer-brief.md`, reading list item 1, sends a reviewer to their role and the Sessions rules in `AGENTS.md`. Name "Notes, credentials and unasked actions" there too.
2. `AGENTS.md`, the credentials rule, allows the session's GitHub access for the repo steps that file and the runbooks ask for. Add the steps the task itself asks for, such as cancelling a stale run.
3. `AGENTS.md`, Implementer, tells the author to name a weakened "check, alert, limit or guard". Review checklist item 25 also lists audit paths and CI security steps; use the same list.
