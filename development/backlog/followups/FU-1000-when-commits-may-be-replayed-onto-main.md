---
id: FU-1000
status: "open"
---

No rule says when a branch's commits may be replayed onto `main`. The merge script's order check reads which plan each commit holds, not when the work was done, so a replay onto the `main` that holds the plan passes it even when the code came before the plan's last APPROVE (D-41). OVT-0014 PR 1 met this, and its code review round 2 sent the question to Stephen.

Done when the merge lane runbook and the review checklist hold the rule he chooses. Round 2's suggestion: commits may be replayed onto `main` only when the work began after the plan's last APPROVE, or Stephen has said yes; the PR notes say so; and the next review compares both histories.
