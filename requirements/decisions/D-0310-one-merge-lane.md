---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-310 One merge lane [PROPOSED 2026-12-10; written by PLAT-0012; amends AGENTS.md's Orchestrator merge step; Stephen said go on the trial]
- Story PRs reach `main` through the merge lane, `development/scripts/merge-lane.sh`. A session whose review returns APPROVE labels the PR `merge-ready` and does not merge it. The steward (the session that runs the lane; for the trial, the thread that plans and reviews) merges labelled PRs one at a time, oldest first, each through `review-and-merge.sh`, so D-43 and every refusal stay as they are.
- A stacked PR waits until its base has merged and GitHub has moved it onto `main`. A PR the lane can't merge loses `merge-ready`, gets `merge-blocked` and one comment, and goes back to its own thread.
- Stephen can still merge anything in the GitHub UI.
*Why:* merges came in bursts from several threads (eight in five minutes on Dec 10), stacked PRs relied on someone remembering the order, and nobody owned a red `main`. One lane gives each of those one owner, and PLAT-0011's numbering at merge needs merges to happen one at a time.
*Alternatives:* GitHub's merge queue (needs an organisation-owned repo); every thread merging its own PRs (today's bursts and no owner).
