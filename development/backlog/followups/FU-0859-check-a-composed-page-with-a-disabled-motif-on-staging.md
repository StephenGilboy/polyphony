---
id: FU-859
picked_up_by: "CAD-0008"
status: "open"
release: OVT-0011
---

OVT-0010 (plan): check once, on staging, that a composed page keeps its other parts when a Motif is Disabled. It is a recorded one-time check, not a live scenario: nothing in CI may run CAD-0008's command, and there is no Enable Tool (D-61).

Whoever holds that command's credentials (Stephen, or an agent on his machine with his go-ahead):
1. reads `/` and sees a composed page showing the Motif's Panel;
2. Disables that Motif, and finds the Panel's note and the rest of the page on `/` and `/index.md`;
3. Enables it, and finds the Panel back.

The result goes in CAD-0008's PR notes. CAD-0008's plan may name another way. The check needs OVT-0011 on staging: if CAD-0008 is ready to release first, change the tag to `release: OVT-0011`, and the result goes in OVT-0011's PR notes. (Done in CAD-0008's PR 3: the tag is moved, so the result goes there.)
