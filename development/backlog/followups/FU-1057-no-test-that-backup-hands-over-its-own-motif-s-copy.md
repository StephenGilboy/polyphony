---
id: FU-1057
picked_up_by: "The next story that changes a Motif's stores, or its own fix PR"
status: "open"
---

Tonic, Fugue and Repertoire each export `Backup`, and a test in each fails when it is gone or gains a method. None holds what it answers. With `copy` answering nothing in any of the three, or `describe` answering an empty list in Fugue, that Motif's tests still pass, because the backup Worker's tests use stand-ins. Add one test in each Motif that calls its real `Backup` over storage with a few rows and gets those rows back, and a `describe` that names its stores. From #700's code review, note 2.
