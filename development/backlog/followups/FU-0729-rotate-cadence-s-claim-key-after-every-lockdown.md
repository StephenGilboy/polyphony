---
id: FU-729
picked_up_by: "OPS-0007 (secret rotation), when it automates Cadence's claim key"
status: "open"
---

FER-0009 (D-37): "Cadence's claim key rotates at once after any Lockdown" is a runbook step today (`development/runbooks/lockdown.md`, "After a Lockdown"), not something the press or the clear does. When OPS-0007 can rotate Cadence's claim signing key without a person, a Lockdown row (web or terminal) should start that rotation, and the clear should wait for it or say it hasn't finished.
