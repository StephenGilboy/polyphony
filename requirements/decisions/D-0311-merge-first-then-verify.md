---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-311 Merge first, then verify [PROPOSED 2026-12-10; written by PLAT-0012]
- The lane does not test labelled PRs together before merging. It merges each PR whose own `check` is green, and the steward watches `main` afterwards: re-run failed jobs once, then find the first bad merge and revert it by PR (runbook `development/runbooks/merge-lane.md`).
- Testing batches before merging (bors style: the labelled PRs on a temporary branch from `main`, the full gate once in the steward's session, then merged in the same order) is added when `main` goes red from two PRs clashing twice within two weeks, or when merges pass about thirty a day.
*Why:* from Dec 7 to Dec 10, `main` was red three times in 81 merges, all flakes and none from PRs clashing. Batch testing costs a full gate per batch and bisecting on failure, for a problem not yet seen.
*Alternatives:* batch testing now (cost without an observed benefit); requiring branches to be up to date (dropped on Dec 10: about a fifth of PR check minutes, and merges in series).
