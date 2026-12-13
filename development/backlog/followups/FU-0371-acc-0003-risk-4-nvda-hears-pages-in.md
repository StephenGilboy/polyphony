---
id: FU-371
picked_up_by: "The next story that touches `lib/tools.sh` for another reason, or when an image Chrome change breaks a run"
status: "open"
---

ACC-0003 (Risk 4): NVDA hears pages in the Windows image's own Chrome, which changes with the image; `run.json` records its version. Pinned win64 rows in `browsers.table` and Windows support in `lib/tools.sh` would pin it as the gate pins WebKit.
