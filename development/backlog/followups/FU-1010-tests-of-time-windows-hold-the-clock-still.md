---
id: FU-1010
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Antiphon's test "counts a duplicate against the limits" fills a sender's hourly limit with real sends on the real clock. The limit counts by the clock's hour, so when the hour ended between two of those sends the count started again and the last send was accepted. That failed #624's CI at 22:00:00 UTC on 2026-12-24. The Worker was right. Other tests of a limit or a deletion day could fail the same way when an hour or a UTC day ended while they ran.
