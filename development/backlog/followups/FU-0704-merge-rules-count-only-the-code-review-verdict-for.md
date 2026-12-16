---
id: FU-704
picked_up_by: "PLAT-0015 PR 2"
status: "closed: PLAT-0015 PR 2 (merge_rules.verdict_key: an APPROVE of another PR of the chain is a different verdict)"
---

merge_rules.check_order (Dec 13, PLAT-0011 PR 3): in a chain of PRs on one story, the notes file on `main` already holds the earlier PR's `## Code review` APPROVE, so a later PR's first commit reads as "changes ... after the Code review APPROVE" and the dry run refuses (seen on #205, which carries PR 2's APPROVE). Count only verdicts added on the branch, or only the round headed for this PR (`### Round n (PR m)`); test with a two-PR chain.
