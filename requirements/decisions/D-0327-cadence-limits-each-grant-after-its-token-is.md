---
group: "2026-12-12 Review evidence (PLAT-0014)"
---

### D-327 Cadence limits each Grant after its token is accepted, and reports last-used after the answer [PROPOSED 2026-12-12; written by CAD-0004; applies D-09, D-06, D-60, OQ-05]
- **Where.** The per-Grant limit runs after Fermata accepts the token (and the held-Scope check), before any Motif or the Motif registry is read or contacted. Its key is `grant:<id>` from Fermata's answer only; nothing a client sends can change it.
- **How.** A Workers Rate Limiting binding, numbers in deploy config (D-06). Over the limit is 429 with a fixed `Retry-After: 60` (the binding's longest period), naming no Grant, number or Motif. A binding that is missing, throws or answers oddly refuses the call with 503: never a pass.
- **Last used.** After the answer, Cadence reports the Grant's use through the TokenAuthority, at most once a minute per Grant per isolate to save calls; Fermata's write changes the row only when the stored time is at least D-09's minute old, so the minute holds across isolates and a late report never moves the time back. A report that fails is logged and never changes the answer.
*Why:* the limit must key on what Fermata vouched for and fail closed; last-used is bookkeeping that must never slow or break a call (the story's intent).
