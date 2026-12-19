---
id: FU-792
picked_up_by: "A later FER story"
status: "open"
---

Dec 19 security review: Pending authenticator secrets that are never confirmed are never removed (migration 0013's no-delete trigger). They are sealed, so this matters only if `OWNER_TOTP_KEY` leaks, but an expiry sweep would close it.
