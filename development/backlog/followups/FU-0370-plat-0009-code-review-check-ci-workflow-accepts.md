---
id: FU-370
picked_up_by: "The next story that changes check.yml"
status: "open"
---

PLAT-0009 code review: `check_ci_workflow` accepts `continue-on-error` and a step `if:` on the gate, suites and a11y jobs, so a failing job could report success and `check` pass. The gap predates PLAT-0009 (the gate job has it on main). Refuse both keys in those jobs.
