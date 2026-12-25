---
id: FU-859
picked_up_by: "CAD-0008"
status: "done (OVT-0011's PR notes, FU-859's two checks: passed on 2026-12-25)"
release: OVT-0011
---

OVT-0010 (plan): check once, on staging, that a composed page keeps its other parts when a Motif is Disabled. It is a recorded one-time check, not a live scenario: nothing in CI may run CAD-0008's command, and there is no Enable Tool (D-61).

Whoever holds that command's credentials (Stephen, or an agent on his machine with his go-ahead):
1. reads `/` and sees a composed page showing the Motif's Panel;
2. Disables that Motif, and finds the Panel's note and the rest of the page on `/` and `/index.md`;
3. Enables it, and finds the Panel back.

The result goes in CAD-0008's PR notes. CAD-0008's plan may name another way. The check needs OVT-0011 on staging: if CAD-0008 is ready to release first, change the tag to `release: OVT-0011`, and the result goes in OVT-0011's PR notes.

**Which run it holds (CAD-0008 PR 3, which moved the tag):** only the first production run that turns `PAGES` on, OVT-0011's PR 5. Runs before that one may go ahead: no environment has a composed page yet, so the check can't be done. It also needs `motif-switch.sh`, CAD-0008's PR 4. The result goes in OVT-0011's PR notes. FU-1001 holds CAD-0008's own run.

**Also before that same run: the Pages already published on production.** `PAGES` makes each one public at `/pages/<slug>`, to anyone and to search engines. Someone with the Owner's sign-in lists them there with `fugue.pages` and shows Stephen the list. A Page he doesn't want public is unpublished first. This follow-up closes only when both checks are done; the result of this one, without a Page's name or words, goes in OVT-0011's PR notes too.
