---
id: FU-879
picked_up_by: "CTR-0011"
status: "done (CTR-0011 PRs 2 to 4: claims name one call, every Motif checks it, and claims that name none are refused)"
---

Gate: this lands before any Motif from outside this repository can be bound or installed. No story for outside Motifs exists yet; the first one names this in its `depends_on` or as its release follow-up (D-371).

Design review of the call path (2026-12-22): signed claims name the Subject, Grant, Motif, Scopes, times and request id, but not the Tool or its arguments. Whoever captured them inside the service-binding network could, within 30 seconds, call the same Motif with other arguments, or another Tool the Scopes allow. FU-878 narrows the Scopes first; this binds the claims to one call.

- Add the Tool's name and a SHA-256 of the exact arguments text Cadence sends (`argsJson`, the bytes as sent, never parsed and written again). Decide whether the hash also covers the other values passed beside the claims: the client's capabilities, `requestState` and `inputResponses`.
- The Motif compares both before it parses the arguments, inside Counterpoint's check, so no Motif can skip it.
- Rollout order: the claims refuse unknown fields (`deny_unknown_fields`), so every Motif must accept the new form before Cadence signs it, and the old form is retired in its own step.
- It changes the Contract and D-04's list of what claims carry, so it needs a new decision.

Neither this nor FU-878 stops an exact replay of the same call. That would need the Motif to accept each request id once, which costs a stored write per call; the plan says whether that is worth it for writes.
