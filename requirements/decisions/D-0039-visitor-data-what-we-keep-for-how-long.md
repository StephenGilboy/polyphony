---
group: "2026-12-06 hardening"
---

### D-39 Visitor data: what we keep, for how long, and forgetting [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED; closes OQ-09]
Per email Fermata keeps: the email, its SubjectId, Grants (the OAuth library's store), last-used per Grant, Audit log entries, and Sign-in link records (hashed token, expiry, used flag). Rate-limit counters are short-lived and keyed by hashed IP or SubjectId.
| Data | Kept for |
| --- | --- |
| Sign-in link records | 24 hours |
| Email, SubjectId, last-used | until 90 days after the Visitor's last Grant ends |
| Audit log entries | 1 year, then deleted |
| Pending owner grants | 24 hours after they end |
A daily job deletes what has expired. **Forget me:** a Visitor who signs in by email link can press one button that revokes their Grants and deletes their email, SubjectId row and last-used rows at once; their Audit log entries keep the SubjectId only, with the email gone, so the Owner can still see that an erased Subject existed. The sign-in page links a short privacy note saying exactly this. The Owner can't be erased this way.
*Why:* keep the least data for the shortest time that still lets Stephen see who connected and spot abuse.
