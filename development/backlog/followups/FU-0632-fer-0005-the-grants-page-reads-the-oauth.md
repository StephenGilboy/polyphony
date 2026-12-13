---
id: FU-632
picked_up_by: "FER-0005 follow-up"
status: "open"
---

FER-0005: the Grants page reads the OAuth library's first 100 Grants for a Subject and says so when there are more. If a Subject ever passes 100, page through `listUserGrants`. Until then, a live Grant past the first 100 records shows as Ended with no Revoke (its record isn't in hand), so the page's "more" line matters.
