---
id: FU-810
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

D-378 (2026-12-20): with FU-808's chat spec fixed, the nightly a11y step still fails under `unshare -rn` on Fermata's `test/a11y/forms.spec.ts` (10 tests in 3 engines). That spec serves Fermata's forms from a loopback server on purpose (D-266: only a real request carries the Origin and Referer headers the network would), and a fresh network namespace has loopback down. Run 50574728194 hid it because pnpm's fail-fast stopped Fermata when Overture failed. Have check.sh's a11y step bring loopback up, as its edge-test and suites steps already do (`loopback_up`); loopback reaches nothing outside the machine, so the step stays offline. No workflow change.
