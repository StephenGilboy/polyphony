---
id: FU-140
picked_up_by: "CTR-0003"
status: "closed: CTR-0003 (PR #49): motifForBinding and BoundMotifs (acceptManifest, visibleTools, route, claimsForCall by Tool name)"
---

CTR-0003, from CTR-0004: expose `motifForBinding`, `BoundMotifs.visibleTools` and `BoundMotifs.claimsForCall(ctx, toolName, now)`, which takes a Tool name, never a `ToolSpec`, so the shell can't hand in a spec routing didn't return (its acceptance list grows by these two).
