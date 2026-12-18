---
group: "2026-12-17 Launch retrospective rollout"
---

### D-371 A follow-up can name the release it blocks, and the production approval reads the list [PROPOSED 2026-12-17; written by PLAT-0022; the Owner approved the launch retrospective's recommendation 10 on 2026-12-17]
- **The field.** A follow-up may carry `release: <story id>` in its front matter: the story that first puts the follow-up's part in production. The backlog lint checks that it names exactly one story that exists.
- **Closed or waived.** A tied follow-up counts as done when its `status` no longer starts with `open`. Only the Owner waives one, by setting its `status` to `waived: Stephen <date>, <reason>` in a pull request he merges or approves.
- **The gate.** Before the Owner approves a production run that releases a story, `development/scripts/numbers.sh index followups --open --release` names no story whose work is in the run. The step is in `development/runbooks/deploy.md`, "Approving production". The release story's plan names the listing under `## Release gate`, and its plan review asks for a tag on any open follow-up the release needs.
*Why:* FU-480 (Overture's site settings) was filed before launch but wasn't on CAD-0005's gate list, so production served 503 on Overture's pages until four fix PRs landed (LRN-0055). The list is generated from the tags, so a release plan can't forget one that is tagged.
*Alternatives:* a hand-kept list in the release plan, checked by the lint (a pull request keyed to another story can't edit that plan under the scope check); a block in the merge lane or the deploy workflow (a release chain closes its own tied follow-ups mid-chain, so a per-PR block would stop the PRs that fix them; kept as the next step if a tagged follow-up still slips past a release).
