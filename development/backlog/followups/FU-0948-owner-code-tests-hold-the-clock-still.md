---
id: FU-948
picked_up_by: "FU-874's fix PR"
status: "done: this PR"
---

`gate` failed on #549 (2026-12-23) in a Fermata test that PR doesn't touch: `test/oauth/lockdown_alerts.test.ts`, "each switch is mailed to the Owner at once", 400 where it expects 303. The test makes an Owner code for the 30-second step before the present one from the real clock, then sends it. When a step ends in between, the code is two steps old and Fermata rightly refuses it. Hold the clock still in every Fermata test file that makes a code from the real clock. Fermata's own code window doesn't change.
