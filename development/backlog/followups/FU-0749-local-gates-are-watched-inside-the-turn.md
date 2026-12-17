---
id: FU-749
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

PLAT-0019's rule 5 (D-370) told a session to start a long local gate in the background, schedule a wake-up and end its turn. An idle cloud container is suspended, and that kills the gate, so the rule cost re-runs. Rule 5 now splits waits: one that doesn't need the container (CI on GitHub, a review in another session, the Owner) ends the turn with a scheduled wake-up; a local gate or any other process in the container is watched inside the turn, with the longest sleeps a call allows and quiet output. AGENTS.md, the local-gate runbook, orchestrator State and D-370 follow. Also adds PLAT-0019 to the PLAT epic list.
