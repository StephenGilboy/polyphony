---
id: FU-1001
release: CAD-0008
picked_up_by: "CAD-0008"
status: "done (CAD-0008's PR notes, The Echo check on staging: passed on 2026-12-25)"
---

CAD-0008 (code review round 1 of PR 3): this holds the first production run that carries CAD-0008's PR 3, where Cadence gains the `OwnerSwitch` entrypoint. Runs with only its PRs 1 and 2 may go ahead. Until PR 4 there is no command, so the entrypoint would be live with nothing that checks the account, CI or the terminal, and no change has gone through it outside tests.

Before that run is approved, PR 4 is on `main` too, and whoever Stephen lets run the command does this once on staging:
1. `motif-switch.sh status staging` shows Echo Online;
2. `disable staging echo`: it prints Disabled, `cadence.motifs` shows Echo Disabled, and Cadence's log has the `motif_transition` line;
3. `enable staging echo`: Echo reads Online again after an accepted probe;
4. the account's list of Workers has none whose name starts with `motif-switch-`.

The result goes in CAD-0008's PR notes, and closes this. The same check with a composed page is FU-859's, which waits for OVT-0011.
