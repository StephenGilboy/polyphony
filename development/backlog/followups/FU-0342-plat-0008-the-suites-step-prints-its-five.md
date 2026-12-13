---
id: FU-342
picked_up_by: "The orchestrator"
status: "open"
---

PLAT-0008: the suites step prints its five slowest units. When the gate job's wall-clock time, or the slowest suites leg's (PLAT-0009), passes 25 min on a pull request, the orchestrator opens a story to bring it down again (the gate job's limit is 45 min, a leg's 30).
