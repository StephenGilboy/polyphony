---
id: FU-1003
picked_up_by: "Whoever runs the local gate on a Mac"
status: "open"
---

`development/scripts/local-gate.sh` can't run on a Mac: the watchdog lists `/proc` (`proc_parents` in `lib/local_gate.py`), which isn't there, and nothing catches the error. PLAT-0016's plan promised a fallback to output only. Found by reading the code in FU-955's review, not on a Mac. Without `/proc`, judge progress by output alone and say so once at the start, or read processes and their CPU time with `ps`; the stop must still reach every process the run started.
