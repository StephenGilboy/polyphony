---
id: FU-511
picked_up_by: "A platform story after PLAT-0010"
status: "open"
---

Plan commits and plan-review rounds on a draft pull request each run `check`. Run it only once a pull request is ready (`pull_request` types including `ready_for_review`, the jobs skipping while draft), and because a skipped required check counts as passing (LRN-0019), have `review-and-merge.sh` confirm a non-skipped, green `check` on the head commit before it merges. Suggested by the lessons thread, Dec 10.
