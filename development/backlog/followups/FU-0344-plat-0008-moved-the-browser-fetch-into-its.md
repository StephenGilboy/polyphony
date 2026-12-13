---
id: FU-344
picked_up_by: "The next story that touches `lib/tools.sh` (ACC or PLAT)"
status: "open"
---

PLAT-0008 moved the browser fetch into its own `browsers` network step, but `lib/tools.sh` (`browsers_ok`) still tells you to "run check.sh --only tools" when a browser tree changed, and `lib/browsers.table`'s header says the tools step fetches them. Both should name `--only browsers`; the files were outside PLAT-0008's paths.
