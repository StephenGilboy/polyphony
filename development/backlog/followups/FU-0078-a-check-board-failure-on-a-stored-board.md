---
id: FU-078
picked_up_by: "ARP-0004, and any story that lowers a limit"
status: "open"
---

A `check_board` failure on a stored Board is an internal error to every caller, with no path or sample (a sample could be private notes). Lowering any `arpeggio-core` limit later first checks every stored Board against the new limits, since one that no longer fits would stop reading back.
