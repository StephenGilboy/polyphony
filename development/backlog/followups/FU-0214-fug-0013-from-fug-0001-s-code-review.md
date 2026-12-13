---
id: FU-214
picked_up_by: "FUG-0013"
status: "open"
---

FUG-0013, from FUG-0001's code review: readers' text doesn't reuse `HttpsUrl` unchanged (it accepts IDN `xn--` hosts, fine for the Owner, not for strangers); consider refusing HTML's legacy entity names written without `;` (`&copy`, `&lt`) in readers' text.
