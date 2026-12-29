---
id: FU-1081
picked_up_by: "Before OVT-0015's PR 6, or the next story that changes the a11y nightly"
status: "open"
---

The takeover test (`pnpm run takeover` in `edge/workers/fermata`, FER-0019, D-441) is run by hand. It needs two things that the nightly browser job doesn't have: Fermata's WASM built, and full Chromium, because the headless shell the job installs can't run it. So a later change could let the mailed code reach an address or a page, and only the tests on local D1 would say so.

Recommendation: a nightly job that builds the WASM, fetches full Chromium through the pinned browsers plan, and runs `pnpm run takeover`. It changes a workflow, so the Owner merges it. Until then, whoever changes `/oauth/grants/inbox-code` or the Inbox code's mail runs it by hand and says so in the PR.
