---
id: FU-326
picked_up_by: "FER-0003, FER-0007 (reassigned by FER-0004's plan)"
status: "open: FER-0004 (PR #85) refuses an Owner authorization that would grant a Private scope (`access_denied`) until FER-0007's Pending owner grant (FU-474)"
---

FER-0004: the Owner chooses Private Scopes on the consent page behind D-34's TOTP code, and the granted `scope` is returned; standard MCP clients never ask for a Private scope (D-195). Until then, document that a client must name the Private Scope in `scope`.
