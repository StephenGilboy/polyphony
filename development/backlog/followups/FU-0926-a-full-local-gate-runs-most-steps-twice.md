---
id: FU-926
picked_up_by: "Its own fix PR"
status: "done (fix PR: the local gate runs its later steps with no network, as CI does)"
---

The suites hold a scenario that proves every step after the fetch needs no network (PLAT-0008). It counts a step the outer gate already passed with no network, and runs the rest itself. CI runs its later steps in a namespace with no network, so nothing is left to run. The local gate ran them with the network, so the scenario ran every one again: a full local gate did the Rust tests, the edge tests, infra and the rest twice, and each new test cost its time twice.

One test added to that. FUG-0014's biggest-Page test wrote the whole Page out again for every Block it added, about 70 seconds in a debug build.

The fix has `local-gate.sh` run the network steps first and the later steps under `unshare -rn`, and has the Page test count its Blocks from the size of one. Done when merged.
