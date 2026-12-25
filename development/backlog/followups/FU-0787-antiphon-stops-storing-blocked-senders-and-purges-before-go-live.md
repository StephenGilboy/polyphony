---
id: FU-787
picked_up_by: "ANT-0006 and ANT-0007"
status: "done: this PR"
release: ANT-0009
---

Dec 19 security review: Antiphon's send path doesn't consult the sender list, so a Blocked sender's Messages are still stored and still count against the shared cap. And the retention schedule exists in antiphon-core but no Worker job purges yet (ANT-0007), so contact details are kept indefinitely. Before ANT-0009's production approval: a Blocked sender is answered as usual and nothing they wrote is stored (D-444), and ANT-0007's purge runs.

ANT-0006 has done the first half: nothing a Blocked sender writes is stored, and the shared count doesn't rise. The purge is ANT-0007's, done with its PR 1.
