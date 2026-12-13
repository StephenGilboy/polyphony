---
group: "2026-12-12 Review evidence (PLAT-0014)"
---

### D-321 The review map is a read-only check's summary and diff annotations; it informs and never approves [PROPOSED 2026-12-12; written by PLAT-0014; applies D-313; keeps D-126 unchanged]
The `review-map` workflow runs on `pull_request` with `contents: read`, no secret and `persist-credentials: false`. Its output is the job summary and `::notice`/`::warning` annotations on the diff. No job writes to the pull request. Nothing in the map is the Owner's approval.
*Why:* a PR comment needs a write token on a job a pull request triggers, which D-126 refuses. The summary and annotations need none and behave the same for forks and Dependabot.
*Alternatives:* a comment edited in place (FU-623; the Owner chose the summary and annotations on 2026-12-12, and a comment would amend D-126 narrowly).
