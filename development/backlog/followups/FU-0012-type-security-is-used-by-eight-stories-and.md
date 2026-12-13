---
id: FU-012
picked_up_by: "INFRA-0003 (owns STORY-TEMPLATE)"
status: "closed: INFRA-0003 added `security` to the template's `type` list"
---

`type: security` is used by eight stories and accepted by the backlog lint, but STORY-TEMPLATE's `type` list doesn't name it; add it. The lint checks that the template's keys equal its own field list, so a story that adds a template field updates `development/scripts/backlog-lint.py` in the same PR.
