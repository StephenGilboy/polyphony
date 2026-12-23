---
id: FU-912
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

INFRA-0004, FU-131: `drift.yml` has failed every time it ran (Dec 12 to Dec 23), so a real change to the live settings would go unseen. What still fails it, and is the repo's to fix:

- a queue's producers, which a Worker's own deploy adds, count as a change by hand;
- a change that is merged but waits for the production approval counts as one too (FU-612's case, still open for later merges);
- `settings.json` expects the variable `POLYPHONY_AGENT_LOGIN`, which can't exist until there is an agent account (D-172's fallback).

Fix all three without hiding a change made by hand. The two empty GitHub environments the check also names (`copilot`, `route-spike`) are for the Owner to delete.
