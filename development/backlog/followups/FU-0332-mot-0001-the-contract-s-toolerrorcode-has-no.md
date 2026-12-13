---
id: FU-332
picked_up_by: "A Contract story (CTR), when Cadence's error mapping needs it"
status: "open"
---

MOT-0001: the Contract's `ToolErrorCode` has no code for a refused call, so a Motif answers `internal` with the fixed message `refused`. If a code is added, it covers every refusal other than an unlisted Tool alike (bad claims, missing Scope, configuration, environment): a Motif's answer must never reveal that a Scope is missing, so the code can't undo D-196 (CTR-0005).
