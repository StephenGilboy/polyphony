---
id: FU-122
picked_up_by: "Orchestrator, at the next story's merge"
status: "open"
---

Run `review-and-merge.sh --dry-run` against a real open PR in each of the next stories' reviews and compare with GitHub: the tests use a stub `gh` and fixture JSON, so pagination, review states and check-run shapes are only checked against what the API was read to return on 2026-12-07.
