---
id: FU-1062
picked_up_by: "The next PR that changes the restore drill, or its own fix PR"
status: "open"
---

From #704's code review, round 3, about `development/scripts/backup/drill/keeper.mjs`, which holds the terminal while the restore drill runs:
- If something outside suspends it (`kill -STOP`), the shell takes the terminal back, and after `fg` a pasted recovery key shows. The runbook says to close the window instead. Take the terminal over again at `SIGCONT`, with a test in a terminal.
- No test fails when the drill isn't given a process group of its own (`detached`), or when the five-second limit after a stop (`PATIENCE_MS`) is gone. Add one for each.
