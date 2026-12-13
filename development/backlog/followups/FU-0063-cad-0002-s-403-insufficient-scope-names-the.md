---
id: FU-063
picked_up_by: "CAD-0003 or CTR-0005's plan"
status: "closed: CTR-0005 (D-196): a missing non-Public Scope answers `UnknownTool`, a Public one `ScopeNotGranted`, in Counterpoint (`claims_for_call` and `authorize_call`); CAD-0002/0003 map them (FU-322)"
---

CAD-0002's 403 `insufficient_scope` names the required Scope, which tells a caller that a private Motif's Tool exists. Decide whether an unknown Tool and a Tool outside the caller's Scopes should get the same answer for Private scopes. CTR-0004 (PR #34) returns `UnknownTool` and `ScopeNotGranted` distinctly; if the answer is "same answer", who gets which answer is an access decision, so it becomes a Counterpoint function in this follow-up's story (D-24), never a branch in Cadence's TypeScript.
