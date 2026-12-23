---
id: FU-842
picked_up_by: "REP-0008, then the story that first makes an Agent Grant"
status: "open"
---

The Agent Grant sits in agent sessions that read untrusted material (B22, B23, accepted risks). Check that Cadence keeps a record of each Agent Grant Tool call (Tool, time, outcome, no argument text) that no agent credential can edit or delete; then review a random sample of those calls on a schedule, not only calls a rule flags, and alert the Owner on calls outside what the Agent Grant's tasks need. Source: 2026-12-21 research refresh (OpenAI, How we detect frontier model misalignment, 2026-10-29).

Checked against `main` at d5cfd01 (2026-12-23): waits. No Agent Grant exists until REP-0008. That spike should say how its calls are recorded, kept and sampled, and that no agent credential can change the record.
