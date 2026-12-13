---
id: FU-322
picked_up_by: "CAD-0002, CAD-0003, FER-0004"
status: "open: CAD-0002 (PR #74) did its half: 403 `insufficient_scope` only for `ScopeNotGranted`, `UnknownTool` answered as an unknown Tool; the PRM `scopes_supported` is CAD-0003's, and FER-0004's remains; FER-0004 (PR #85) did its part: the token response's `scope` is what was granted (one `splitScopeRequest`, then `grantScopes`; Counterpoint needs no `grantScopeRequest`), so only CAD-0003's PRM `scopes_supported` remains; CAD-0003 PR 1 did it (`scopes_supported` is `publicScopes()`, never `offline_access`), and its PR 2 runs `checkHeldScopes` on Fermata's answer"
---

CAD-0002 and CAD-0003, from CTR-0005 (D-196): 403 `insufficient_scope` only for `ScopeNotGranted` (a Public Scope), `UnknownTool` mapped like a Tool no Motif lists; PRM `scopes_supported` is `publicScopes()` without `offline_access`; CAD-0003 runs `checkHeldScopes` on Fermata's token props. FER-0004 returns the granted `scope` when it differs from the request (RFC 6749 §3.3). CTR-0005 code review: `grantScopes` takes the OAuth string, so a caller holding `splitScopeRequest(...).scopes` would join it back; consider a Counterpoint export `grantScopeRequest(scope, subject, owner)` that splits and grants in one call (a CTR change, planned with FER-0004).
