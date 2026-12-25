---
id: FU-1019
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`development/scripts/tests/environments/unit/guard-output.test.mjs`, "given any command that isn't an upload, neither its config nor its environment holds a private setting", and "given an upload that fails, either kind, ..." look for their made-up numbers in the whole environment of each command, and that includes the machine's own `PATH`. A session whose `PATH` has a folder with one of those numbers in a random name fails both on every run, and so every full local gate. FU-1009 was the same flaw with random keys. Look only at what the guard adds or passes on from the job's settings, or leave out what the machine itself brought, and test that a private setting put in any variable is still found.
