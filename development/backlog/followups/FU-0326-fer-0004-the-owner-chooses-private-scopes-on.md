---
id: FU-326
picked_up_by: "FER-0003, FER-0007 (reassigned by FER-0004's plan)"
status: "done: FER-0017 PR 3 (the consent page offers one fixed set, the agents' Scopes; choosing any Private Scope there is dropped, because nobody needs it today)"
---

FER-0004: the Owner chooses Private Scopes on the consent page behind D-34's TOTP code, and the granted `scope` is returned; standard MCP clients never ask for a Private scope (D-195). Until then, document that a client must name the Private Scope in `scope`.
