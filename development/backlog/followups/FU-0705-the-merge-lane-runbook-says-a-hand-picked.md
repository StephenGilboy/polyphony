---
id: FU-705
picked_up_by: "merge steward"
status: "open"
---

Merge-lane runbook (Dec 13, PLAT-0011 PR 3 review): the merge check doesn't look up numbers at or below the ledger's latest floor, so a hand-picked number below the floor passes unless `main` already has it. Add one sentence telling the steward to ask about any new number below the floor in a PR opened after the cutover (2026-12-13), and to compact only when no open PR holds a claim above the old floor.
