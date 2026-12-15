---
id: FU-737
picked_up_by: "Its own fix PR (CI flake on #261 and #263, Dec 15)"
status: "done: this PR"
---

`deploy.test.sh`'s staging deploy-order scenario took the first matching line with `grep ... | head -1` inside a command substitution assigned under `set -euo pipefail`. When the fake pnpm log is long enough, `head` closes the pipe while `grep` is still writing, `grep` dies of SIGPIPE ("grep: write error: Broken pipe"), the pipeline's status is 141, and the assignment ends the scenario as FAILED. It failed CI on #261 and #263 on Dec 15 and passed on re-run. `grep -m1` stops at the first match itself, so nothing is left writing into a closed pipe.
