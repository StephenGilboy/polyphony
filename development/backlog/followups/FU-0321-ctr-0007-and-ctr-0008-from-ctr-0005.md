---
id: FU-321
picked_up_by: "CTR-0007, CTR-0008 re-survey"
status: "open"
---

CTR-0007 and CTR-0008, from CTR-0005: `CallContext`'s fields are private, built by `CallContext::verified(..)` (a SubjectId) or `CallContext::chat(..)`, with accessors; `ScopeClaims::subject()` is a `Subject`. D-196 is in `claims_for_routed`, so CTR-0007's `check_call` answers `ScopeNotGranted` the same for every state on a Public Scope and `UnknownTool` for any other Scope in every state. New error variants go after CTR-0005's block (`InvalidEmail`, `EmailTooLong`, `ScopeRequestTooLarge`, `ScopesNotGrantable`).
