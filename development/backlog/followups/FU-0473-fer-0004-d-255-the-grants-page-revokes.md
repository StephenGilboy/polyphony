---
id: FU-473
picked_up_by: "FER-0005"
status: "open"
---

FER-0004 (D-255): the Grants page revokes through the library's `revokeGrant` and writes `revoked` first, with the same one-end-entry rule (`audit_log_one_end`), so the TokenAuthority refuses its tokens at once.
