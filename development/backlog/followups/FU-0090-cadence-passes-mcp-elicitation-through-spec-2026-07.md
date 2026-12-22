---
id: FU-090
picked_up_by: "CTR-0010, CAD-0012"
status: "done (CTR-0010 PR 1 and PR 2; CAD-0012 PR 1 and PR 2)"
---

Cadence passes MCP elicitation through (spec 2026-07-28, `InputRequiredResult` and the retried request with `inputResponses` and `requestState`): a Motif's Tool result may ask for form-mode input; Cadence forwards it only if the client declared the capability, and passes the answer back to the same Motif on the retried call with fresh claims. Counterpoint's `ToolResult` gains the variant in Contract 0.2.1, a patch in the 0.2 class, not a minor: a 0.y minor is its own compatibility class and would split Cadence from the Motifs during a one-at-a-time deploy (CTR-0010's plan, drift 1). Antiphon's confirmation (D-92) needs it. Per the spec: client capabilities arrive per request in `_meta["io.modelcontextprotocol/clientCapabilities"]`; form schemas are flat primitives; the person may edit before accepting; `requestState` round-trips through the client unchanged.

Antiphon's side of the round trip (wiring into its `call()`, `REQUEST_STATE_KEY`, the nonce record and the moved ANT-0003 lines) is FU-765, picked up by an ANT story after this one.

Fugue's side of the round trip (wiring into `fugue.respond`, its requestState key and nonces) is FU-771, picked up by a FUG story after this one.

Counterpoint's half is CTR-0010: the input-required result, its form checks and MCP rendering (PR 1, #427), and the retried call, `check_answers` and `form_elicitation_declared` (PR 2). Cadence's half (forwarding, the capability check, the retry with fresh claims) is CAD-0012.
