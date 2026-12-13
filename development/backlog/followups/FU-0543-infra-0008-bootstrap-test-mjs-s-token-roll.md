---
id: FU-543
picked_up_by: "INFRA-0008 (fixed); any later bootstrap change"
status: "done"
---

INFRA-0008: `bootstrap.test.mjs`'s token-roll test read the real clock and failed in CI when the call crossed a second boundary (`expires in 90.0000001 days`). Fixed in INFRA-0008 with a fixed `Date.now` and an exact `expires_on`; other bootstrap tests that read the clock should do the same if they flake.
