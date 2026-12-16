---
id: FU-701
picked_up_by: "FER-0010 PR 1 and PR 2 (done: grants_session row in the table, the run deletes expired sessions, /privacy lists it)"
status: "done"
---

OVT-0009 PR 2 review (Dec 13): Fermata's Grants page sessions (`grants_sessions`: a keyed session hash, SubjectId, start time, Owner flag) have no row in Counterpoint's retention table; a session past its sign-in-link lifetime stays stored until sign-out. Add the row and let FER-0010's job delete expired sessions, and `/privacy` lists it from the table.
