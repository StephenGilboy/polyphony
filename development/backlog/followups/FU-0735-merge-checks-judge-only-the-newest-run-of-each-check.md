---
id: FU-735
picked_up_by: "fix(FU-735)"
status: "closed: fix(FU-735)"
---

The merge script (`merge_rules.check_ci`) judged every check run on the head, so a run that GitHub cancelled because a newer run of the same check started (`cancel-in-progress` in `review-map.yml`) refused the PR even though the newer run passed. The lane refused #254 and #256 this way on Dec 15. For each check name and app, only the newest run on the head counts (by check-run id, which GitHub assigns in order); an older cancelled, failed or pending run of the same check is superseded. A newest run that is cancelled, failed or pending still refuses.
