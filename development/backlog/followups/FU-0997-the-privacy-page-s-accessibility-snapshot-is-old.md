---
id: FU-997
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

ANT-0007 (#605) rewrote what the privacy notice says about Messages, but the page's committed accessibility snapshot (`edge/workers/overture/test/a11y/__aria__/a11y.spec.ts/overture.privacy.1.aria.yml`, the sample that lists every component) kept the old words. The nightly accessibility check would fail on it in all three browsers. Pull requests don't run that check (D-354, D-378), so #605 was green.
