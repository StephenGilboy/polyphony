---
id: FU-838
picked_up_by: "CAD-0012"
status: "open"
---

REP-0005 PR 3 gives Repertoire's `call` RPC three optional arguments after `argsJson`: the client request's `_meta` as JSON text, and on a retried call its `requestState` and `inputResponses` (JSON text), each exactly as received (null when absent). CAD-0012 passes them in that order, unparsed (so a repeated key stays Counterpoint's to judge), and sends `_meta` on every `tools/call`: without it `repertoire.approve` and widening answer "This needs a client that shows forms". Other Motifs that ask forms (FU-765, FU-771) take the same three arguments.
