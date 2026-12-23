---
id: FU-886
picked_up_by: "Its own fix PR"
status: "done (fix PR: a file the change deletes or renames still counts as read)"
---

Found by FU-885's code review. `affected.py` counts a file as read by the gate's scripts only while the file is tracked at the head. When a change deletes or renames a crate or edge file that a script imports and leaves the script alone, the read no longer counts, both plans say "affected", and the suites don't run, though the script's import is now broken. The local gate plans the same way, so only the nightly run would catch it. Checked on `main` at 84ae3022 with `edge/workers/motif-repertoire/src/domain/manifest.ts`.

Count a script's read of a changed path also when the path is gone at the head, for both plans. Add a scenario: given an edge file a gate script imports, when a change only deletes or renames it, then both plans run everything.
