---
group: "2026-12-23 One spend ceiling (OPS-0008)"
---

### D-421 Every model call reserves its cost against one daily ceiling, in micro-dollars [PROPOSED 2026-12-23 by OPS-0008; replaces part of D-29; amends D-93, D-114; applies D-13, D-06]
- **It replaces this sentence of D-29:** "The reserve/commit/release ledger in micro-dollars (D-13) comes back only if a paid third-party model becomes callable." It comes back now, for every model call, Workers AI included.
- **Two ceilings, one bill.** Staging and production each have one daily spend ceiling, so the most a day can cost is the two added together.
- **Caps.** Each use of models has a cap below its environment's ceiling. The figures are private settings, set by the Owner.
- **The counter.** A small Worker, `spend`, holds it. A Worker that binds Workers AI must also bind `spend`, and is known to it by the entrypoint it binds.
- **Reserve, then settle.** A caller reserves the most its call could cost before calling, and settles to the real cost after. No answer from the counter means no model call.
- **The unit** is micro-dollars, from Cloudflare's published Neuron prices. D-29's token counter stays for the chat's per-model caps, inside this one. Triage (D-93) and moderation (D-114) have no counter of their own.
- **Alerts.** The Owner gets one mail when a cap is first reached in a day and one when the ceiling is.
*Why:* separate caps add up to whatever the number of callers makes them, and tokens of different models can't be added.
*Alternatives:* the counter in Cadence (a Motif would bind the Worker that binds it); AI Gateway's budgets (they record cost after the call, so calls at the same moment can pass the limit); a cap per caller and no ceiling (the sum holds only until somebody adds a caller).
