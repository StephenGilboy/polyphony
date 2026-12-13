---
id: FU-029
picked_up_by: "INFRA-0004 (PLAT-0004 did not: `review-and-merge.sh` refuses a `requirements/` PR until it exists)"
status: "closed (identity half): INFRA-0004, D-172: agents get their own GitHub identity (write, never reviewer), prevent self-review on; required code-owner review is FU-271"
---

Agents open PRs under Stephen's account, so GitHub can't count his approval as a review. Give agents their own GitHub identity (write, not admin), then turn on required code-owner review (new decision).
