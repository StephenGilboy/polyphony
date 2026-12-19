---
id: FU-787
picked_up_by: "ANT-0006 and ANT-0007"
status: "open"
release: ANT-0008
---

Dec 19 security review: Antiphon's send path doesn't consult the sender list, so a Blocked sender's Messages are still stored and still count against the shared cap. And the retention schedule exists in antiphon-core but no Worker job purges yet (ANT-0007), so contact details are kept indefinitely. Before ANT-0008's production approval: Blocked senders are refused before anything is stored, and ANT-0007's purge runs.
