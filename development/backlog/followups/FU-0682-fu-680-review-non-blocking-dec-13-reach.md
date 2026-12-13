---
id: FU-682
picked_up_by: "Before CAD-0005's live checks change"
status: "open"
---

FU-680 review (non-blocking, Dec 13): `reach()` in `reachability.production-routes` reads any error other than a `LiveCheckError` as no answer, so a bug in the scenario itself would pass a held Worker silently. Narrow it to fetch's network failures (`TypeError`, `AbortError`, `TimeoutError`), and add the missing test that a `LiveCheckError` is still thrown (a mutant removing the rethrow survives today).
