---
group: "2026-12-15 Merge and local gate speed"
---

### D-361 A caught-up stacked PR merges through the lane when its content is exactly what its review approved [PROPOSED 2026-12-15; written by PLAT-0015; asked for by Stephen 2026-12-15; narrows PLAT-0004's "a merge commit must merge main"; keeps D-310 to D-314]
- **The guarantee.** The Code review APPROVE records the base the reviewer diffed against (`base <sha>`, read only from the reviewer's verdict commit). That base must already be on `main` (an ancestor of `main`, or a merged PR's recorded final head, or an earlier head of that PR, whose squash is on `main`) and an ancestor of the approved commit. The head's tree must equal `git merge-tree --merge-base <base> <merge-base(main, head)> <approved commit>`, clean. Anything else is refused.
- **Defence in depth.** The base PR's squash is an ancestor of the head, and every merge parent not on `main` is a merged PR's recorded final head or its ancestor.
- A later push to the base that the reviewed head missed stays, and nothing is reverted; a conflict refuses. A stacked PR that needs the Owner for any other reason (D-313) still goes to the Owner. The squash message names the base PR, its final head, its squash and the tree checked.
*Why:* stories are chains of small squash-merged PRs. After each base squash, the next PR carried history the lane refused, so the Owner got a by-hand card for 13 of the 15 stacked PRs that needed him for nothing else (Dec 13 to 15). What matters is the content that lands, not the shape of its history.
*Alternatives:* force-push rebases (blocked for agents, and they rewrite reviewed commits); accept any merge commit that adds nothing under `--cc` (lets an unmerged middle PR's commits ride in); infer the reviewed base from the history (plan review found it lets an unmerged middle PR through).
