---
id: FU-066
picked_up_by: "CTR-0008 or the story picking up FU-011"
status: "closed: CTR-0008 (PR #42): `ToolAnnotations` carries `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`; read-only with destructive is refused, unknown hints are refused, no access rule reads them"
---

CTR-0008 takes the `readOnlyHint` and `destructiveHint` annotations from FU-011's scope (and adds `destructiveHint`, which FU-011 didn't list); whichever lands first does them, and FU-011 keeps the output schema and structured content.
