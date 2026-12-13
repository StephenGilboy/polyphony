---
group: "2026-12-12 Review evidence (PLAT-0014)"
---

### D-320 Review evidence is made by the base commit's tools in CI, never by the pull request's author [PROPOSED 2026-12-12; written by PLAT-0014; applies D-270]
The review map's script, its package and its risk rules run from the base commit's copies (`git show`), as `affected.py` does; head content is read only through `git diff`. With no base copy the job reports that and passes; it never runs the pull request's copy. A pull request that changes any workflow is told, in the merge lane's `needs-owner` comment (built from `main`), that its review map is not evidence for it, because GitHub runs a `pull_request` workflow from the pull request's own copy.
*Why:* the Owner can't follow every agent-written diff, and the agent's own account is the thing being judged. Evidence the author can't edit is worth reading; narration isn't.
*Alternatives:* agents post the map from their sessions (the author makes its own evidence, and under D-172's fallback agent and Owner look the same); `pull_request_target` or `workflow_run` (default-branch workflow, but a write token on runs a pull request triggers; see D-321).
