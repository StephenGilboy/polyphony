---
id: FU-1066
picked_up_by: "The next change to `tool_ok` in `development/scripts/lib/tools.sh` (a gate script, so the full gate)"
status: "open"
---

At use, `tool_ok` checks the sha256 of the fetched file in `target/gate/dl` and a note beside the copy in `target/gate/bin` that says which file it came from. It never hashes the copy itself, and that copy is what the gate runs or reads: a rules file changed in `bin` after the tools step would be used by the secrets step. Older than FU-1065, found in its code review. CI starts from an empty `target/`, so this matters most for a machine that keeps one. Record the copy's own sha256 when it is made and check it at use, or take it from the checked file each time.
