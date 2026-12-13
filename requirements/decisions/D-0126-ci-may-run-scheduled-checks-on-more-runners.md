---
group: "2026-12-07 Accessibility"
---

### D-126 CI may run scheduled checks on more runners, keep artifacts and file issues, under a narrow policy [PROPOSED 2026-12-07; amends PLAT-0002's workflow policy and D-15; needed by ACC-0003 and ACC-0004]
The workflow policy (`development/scripts/lib/workflow-policy.mjs`) allows only `push` and `pull_request`, only `ubuntu-24.04`, read-only permissions and two actions. Real screen readers and the daily sweep need more, so the policy widens exactly this far:
- **Triggers:** `schedule`, for workflows that run `main` only.
- **Runners:** the hosted macOS and Windows images Guidepup supports, named exactly (no `-latest`), for the screen-readers workflow only.
- **Actions:** `actions/upload-artifact` and Guidepup's setup action, each at a reviewed full SHA like the others.
- **Permissions:** `issues: write` only on a job that runs from `schedule` on `main`, never on a job a pull request can trigger, and never with `contents: write`. Every other job stays read-only.
- Pull request runs, including from forks, still get a read-only token and no secrets (D-15); they upload artifacts (screenshots, axe reports, transcripts) for the Reviewer, and nothing else.
*Why:* hosted minutes are free on a public repo, and these checks are where they buy the most; each widening is the smallest that makes the check possible, and the policy's tests pin every one.
