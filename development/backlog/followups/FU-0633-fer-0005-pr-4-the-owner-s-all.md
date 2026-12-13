---
id: FU-633
picked_up_by: "FER-0005 follow-up"
status: "open"
---

FER-0005 PR 4: the Owner's all-Grants view calls `listUserGrants` once per Subject. Past a few hundred Subjects, keep a D1 index of live Grants instead.
