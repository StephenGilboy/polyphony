---
id: FU-014
picked_up_by: "INFRA-0002, CTR-0003 (their surveys)"
status: "closed: INFRA-0002 (PR #20) and CTR-0003 (PR #49: gate.test.sh in its paths)"
---

INFRA-0002 and CTR-0003 each add a gate step, so each needs `development/scripts/tests/gate/gate.test.sh` in its `paths:` (one line of the step list). It is on the lint's shared-paths list, so INFRA-0004's `development/scripts/tests/gate/**` won't count as an overlap with that exact entry; check that when adding it.
