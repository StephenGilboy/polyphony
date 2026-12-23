---
id: FU-326
picked_up_by: "FER-0003, FER-0007 (reassigned by FER-0004's plan)"
status: "open: Private Scopes are granted behind the authenticator's code (FER-0007) and `runbooks/owner-sign-in.md` says to name them in `scope`; choosing them on the consent page is not built"
---

FER-0004: the Owner chooses Private Scopes on the consent page behind D-34's TOTP code, and the granted `scope` is returned; standard MCP clients never ask for a Private scope (D-195). Until then, document that a client must name the Private Scope in `scope`.
