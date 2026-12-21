---
id: FU-846
picked_up_by: "Its own fix PR"
status: "done (fix PR: a capped model is a WARNING, not a failure)"
---

OVT-0007 (2026-12-21): deploy runs 50731834152 (12d9a72) and 50734302929 (8cca868) failed `staging-live` on `overture.chat-tool-question`, "qwen-27b: status 429 (cap)". Staging's daily model caps are small on purpose, and every deploy run spends from them: a passing run's Tool question made 1 to 3 Tool calls per model, so several model calls each. After six runs on 2026-12-21 (UTC day) Qwen's cap was used up, and every later run failed until the cap resets at 00:00 UTC, which held every production run back from the Owner's approval.

A 429 `cap` is staging refusing as configured (D-29), not a fault. The fix: the Tool question counts a model refused `cap` (429 before the call, or only `cap` error events mid-answer) as a WARNING naming it, and passes when every other model answers; with no Tool call proved because of a cap, that is a WARNING too. Any other refusal (`limited`, `failed`, a non-cap error event) still fails. The live report adds a `::warning` annotation for any pass whose detail says WARNING, so a capped run shows on the run page. Done when merged and a capped run's `staging-live` passes with the warning.
