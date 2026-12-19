---
group: "2026-12-19 Nightly a11y back on"
---

### D-378 The nightly a11y check runs again; the rest of the D-354 pause stays [DECIDED by Stephen 2026-12-19 ("You can turn the nightly check on a11y back on"); amends D-354's nightly line]
- **The nightly.** `a11y-nightly.yml` sets `POLYPHONY_A11Y=1` for its job, so its browsers fetch and its offline `check.sh --only a11y` run for real again, every night on `main` (D-129's shape, unchanged). The workflow is enabled again in GitHub once this merges. A failure is a red run on `main`.
- **Unchanged until Stephen says more:** the local gate and pull request CI still pass the `browsers` and `a11y` steps at once without `POLYPHONY_A11Y=1`, and the review and plan checklists keep their paused a11y items (D-354). FU-724 tracks the rest; FU-376 (a11y back on pull requests) still follows it.
*Why:* production is live (CAD-0005), so the reason for pausing the nightly is gone, and the nightly costs agents nothing: it runs on GitHub's schedule, not in anyone's local gate. It shows what the pages built since Dec 14 need before the gate step comes back.
*Alternatives:* turn everything in FU-724 back on at once (Stephen asked for the nightly only); leave the nightly off until FU-724 (no a11y signal at all on the live pages meanwhile).
