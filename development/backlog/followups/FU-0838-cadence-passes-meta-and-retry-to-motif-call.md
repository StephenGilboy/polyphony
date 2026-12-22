---
id: FU-838
picked_up_by: "CAD-0012"
status: "done (CAD-0012 PR 1 and PR 2: _meta narrowed to the capabilities key, the retry's two arguments as received)"
---

REP-0005 PR 3 gives Repertoire's `call` RPC three optional arguments after `argsJson`: the client request's `_meta` as JSON text, and on a retried call its `requestState` and `inputResponses` (JSON text), each exactly as received (null when absent). CAD-0012 passes them in that order and sends `_meta` on every 2026-07-28 `tools/call`: without it `repertoire.approve` and widening answer "This needs a client that shows forms". Other Motifs that ask forms (FU-765, FU-771) take the same three arguments.

Done as built (CAD-0012): the fourth argument holds only the `io.modelcontextprotocol/clientCapabilities` key (no client name, trace or custom keys), and is null for a 2025-era request and the public chat. The fifth and sixth come from Cadence's own parse of the request body, so an entry the MCP SDK would drop still reaches the Motif; `inputResponses` is that parse re-serialised, so a repeated key arrives already collapsed by `JSON.parse`, not as the client sent it. Both are null when absent, on the 2025 era and in the chat.
