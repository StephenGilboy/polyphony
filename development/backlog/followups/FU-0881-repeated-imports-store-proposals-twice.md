---
id: FU-881
release: REP-0010
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`repertoire.import` is the one write Tool that isn't safe to repeat: the same call sent twice, such as a retry after a timeout, stores a second open Proposal for every Lesson in it, and the Owner has to find and decline the copies. A repeat stores nothing that is already open and says so, while a changed Lesson is still a new Proposal. It lands before Repertoire is on production.
