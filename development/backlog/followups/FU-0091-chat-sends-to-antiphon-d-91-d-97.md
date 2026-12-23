---
id: FU-091
picked_up_by: "OVT-0003 (which adds `PublicChat`) with CTR-0005 for the Scope set; then the OVT chat stories"
status: "open: CTR-0005's part done (`ScopeSet::chat_model()`, `chatModelScopes()`, and `chatClaimsForCall` for chat calls); OVT-0003 and the chat stories remain"
---

Chat sends to Antiphon (D-91, D-97, OQ-17). Counterpoint: `ScopeSet::chat_model()` (Public minus write Scopes), which `PublicChat` (D-82) uses for listing and calling. Cadence: a narrow `PublicChat` method that accepts only `antiphon.send` and carries Overture's hashed chat session id into the call. Overture: the model may help the visitor write the Message, shown as a card the visitor reads, edits and sends by clicking, after a fresh Turnstile check; rendered as text like every chat answer (D-86).

Antiphon's side (keying limits and duplicates by the session id, marking chat Messages unverified, the moved ANT-0003 lines) is FU-764. The session id reaches Antiphon as a claims field this follow-up's Cadence method fills.

The Cadence method that sends is the chat's first write, so it adopts D-404: hold the call and use the timed-out-write answer. Today `PublicChat` passes neither.
