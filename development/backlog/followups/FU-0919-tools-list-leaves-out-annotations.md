---
id: FU-919
picked_up_by: "A CAD story"
status: "open"
---

OVT-0004 (plan review round 1): Motif manifests declare MCP's Tool annotations (CTR-0008), but Cadence's `mcpTools` (`edge/workers/cadence/src/domain/listing.ts`) sends clients only the name, description and input schema. OpenAI's guide says ChatGPT counts a Tool without `readOnlyHint` as a write and asks the person to confirm it, so a visitor there may have to approve every read. Pass the declared annotations through `tools/list`. They stay hints: no check in Cadence may depend on one.
