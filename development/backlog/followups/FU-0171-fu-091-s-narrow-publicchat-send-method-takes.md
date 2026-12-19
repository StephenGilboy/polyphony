---
id: FU-171
picked_up_by: "FUG-0012 (Cadence side, extending FU-091's method); the OVT chat stories and FUG-0010 (Overture side)"
status: "open"
---

FU-091's narrow `PublicChat` send method takes a closed list of click-only Tools instead of `antiphon.send` alone: `antiphon.send`, `fugue.respond`, `fugue.react`, `fugue.vote`, each carrying the hashed chat session id. Overture's send card gains a Response form, and post pages' Reaction and Vote buttons use the same path after Turnstile (D-113, D-117).

Fugue's side (keying chat Responses, Reactions and Votes by the session, marking them unverified, the web tally) is FU-772, picked up by a FUG story after FUG-0012.
