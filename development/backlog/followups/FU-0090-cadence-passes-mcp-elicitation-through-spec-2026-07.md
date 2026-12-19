---
id: FU-090
picked_up_by: "A CTR story after CTR-0004, with a CAD story"
status: "open"
---

Cadence passes MCP elicitation through (spec 2026-07-28, `InputRequiredResult` and the retried request with `inputResponses` and `requestState`): a Motif's Tool result may ask for form-mode input; Cadence forwards it only if the client declared the capability, and passes the answer back to the same Motif on the retried call with fresh claims. Counterpoint's `ToolResult` gains the variant in a minor contract version. Antiphon's confirmation (D-92) needs it. Per the spec: client capabilities arrive per request in `_meta["io.modelcontextprotocol/clientCapabilities"]`; form schemas are flat primitives; the person may edit before accepting; `requestState` round-trips through the client unchanged.

Antiphon's side of the round trip (wiring into its `call()`, `REQUEST_STATE_KEY`, the nonce record and the moved ANT-0003 lines) is FU-765, picked up by an ANT story after this one.

Fugue's side of the round trip (wiring into `fugue.respond`, its requestState key and nonces) is FU-771, picked up by a FUG story after this one.
