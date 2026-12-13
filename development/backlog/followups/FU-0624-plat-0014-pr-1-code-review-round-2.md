---
id: FU-624
picked_up_by: "PLAT-0014 PR 2"
status: "done: PR 2 drops empty items in `not_checked`; `review-map.test.sh` asserts an empty bullet is no list"
---

PLAT-0014 PR 1 code review round 2: an empty bullet under `#### Not checked` (`- ` alone) parses as `[""]`, so the message builder neither refuses nor prints a Not checked line. Drop empty items in `merge_rules.not_checked` and assert it.
