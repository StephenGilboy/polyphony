---
id: FU-328
picked_up_by: "The story that builds D-140's TokenAuthority"
status: "closed: CAD-0010 is withdrawn (D-291), so no Access TokenAuthority will be built"
---

D-140's staging Access TokenAuthority passes its configured Scopes for the synthetic CI Subject through `check_held_scopes` (`checkHeldScopes`), so a misconfigured Private scope fails at startup (CTR-0005).
