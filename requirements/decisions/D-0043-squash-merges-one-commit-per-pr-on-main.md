---
group: "2026-12-06 process"
---

### D-43 Squash merges; one commit per PR on `main`, with a message that carries the context [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED; amends D-21]
- Every change reaches `main` through a PR, merged as a squash: one commit per PR, linear history, no merge commits, no rebase merges. Branch commits (`plan`, `test`, `feat`, ...) stay as they are inside the PR for review, and GitHub keeps them with the PR.
- The repo's squash default is "Pull request title and description" (set by Stephen 2026-12-06), so the PR title and description *are* the commit message. `.github/pull_request_template.md` lays the description out to `development/merge-message-template.md`. Its subject is `<type>(<ID>): <story title> (#<PR>)`; its body records the intent, what changed and why, decisions touched, deviations from the story, security scenarios covered, tests, outside research used (D-42), plan and code review verdicts, follow-ups, and links to the story, plan and PR notes. Anyone reading `git log` on `main` can understand a change without opening GitHub.
- For a story PR, `review-and-merge.sh` rebuilds the description from the story, the approved plan, the PR notes and the review verdicts, updates the PR with it, and then squash-merges, passing the same title and body explicitly so the result doesn't depend on the setting. A PR that isn't a story (docs, Dependabot) uses the same template with the story fields left out.
- Checks that look at commit order on the branch (plan before code, D-41) run before the squash.
- Repo settings (with D-40's): allow squash merging only; default squash message "Pull request title and description" (done); branch protection on `main` requires linear history; head branches are deleted after merge.
*Why:* one commit per change keeps `main` readable and easy to revert, and a full message keeps the context with the code after the PR page is forgotten.
