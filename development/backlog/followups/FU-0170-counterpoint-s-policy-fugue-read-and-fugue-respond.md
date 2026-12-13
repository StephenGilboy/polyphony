---
id: FU-170
picked_up_by: "CTR-0005"
status: "closed: CTR-0005 (policy table)"
---

Counterpoint's policy: `fugue:read` and `fugue:respond` are in the Public scope set, `fugue:respond` is a write Scope so `ScopeSet::chat_model()` leaves it out; `fugue:read_private` and `fugue:write` are Private (D-113, D-115).
