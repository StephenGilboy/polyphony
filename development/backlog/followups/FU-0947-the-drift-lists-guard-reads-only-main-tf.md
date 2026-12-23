---
id: FU-947
picked_up_by: "Its own fix PR, or the next change to the drift check"
status: "open"
---

FU-912 (code review round 2): the unit scenario that guards `WAITING_OUTPUTS` ("only the zone facts read the account", `development/scripts/tests/infra/unit/plan-summary.test.mjs`) reads only each module's `main.tf`. A data source in a module's second file, or in a module nested inside it, could feed a listed output unnoticed, and a change by hand to that setting would then pass the drift check. No module does either today. Read every `.tf` file under each module's folder except `tests/`, and fail on a module that calls another.
