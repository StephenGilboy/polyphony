---
id: FU-724
picked_up_by: "Its own fix PR, right after CAD-0005 releases to production"
status: "open"
---

D-354: turn the a11y checks back on once CAD-0005 is out. Remove `a11y_paused` from `development/scripts/lib/tools.sh` and its calls in `fetch_browsers` and `check.sh`'s `step_a11y` (and the `POLYPHONY_A11Y` lines in check.sh's header); in `tests/gate/gate.test.sh` drop the `POLYPHONY_A11Y=1` prefixes and the `given_the_a11y_pause_...` scenario; remove the "paused" notes from `development/review/checklist.md` item 22, `development/review/plan-checklist.md` item 14 and `development/review/accessibility.md`; then run `check.sh --only browsers --only a11y` and fix or file what it finds in the pages built meanwhile. FU-376 follows.

The nightly part is done by D-378 (2026-12-19): `a11y-nightly.yml` sets `POLYPHONY_A11Y=1` for its job and is enabled again in GitHub. When the rest lands, drop that env line too, since the gate then runs a11y without it. Read the nightly's first runs before starting: they show what the pages built meanwhile need.

A test for `/accessibility` (ACC-0005) reads `a11y_paused` and `POLYPHONY_A11Y`, so it changes with them. The page's words about what runs on every change need another look then too. ACC-0004 waits for this follow-up.
