---
id: FU-483
picked_up_by: "FER-0003, FU-470's release PR"
status: "open"
---

OVT-0001 (D-261): Fermata's pages reuse the page shell and `@polyphony/site-shell`'s manifest (a test pins its head links to the manifest's entries; no CSS of its own for the shell). Fermata's pages leave `held.json` in an environment only once Overture is deployed there, and that PR (FU-470) checks it.
