---
id: ANT-0007
context: Contact
epic: ANT
title: Retention, the daily purge and Forget me
type: edge
wave: null   # after ANT-0003 and FER-0010
branch: story/ANT-0007-retention-and-forget
model_tier: top
paths:
  - edge/workers/motif-antiphon/**
depends_on: [ANT-0003, FER-0010]
decisions: [D-39, D-99]
blocked_by_oq: []
acceptance:
  - "Given Messages past antiphon-core's retention schedule, when the daily Cron Trigger runs, then they and their Triage results and Notification records are deleted, and the run logs counts only"
  - "Given Fermata's Forget me for a Subject (FU-093's mechanism), when it reaches Antiphon, then every Message, Known or Blocked row and change record for that Subject is deleted, and the answer says how many"
  - "Antiphon's privacy wording for the sign-in page's note (D-39) says what is kept, for how long, and that emails already sent to the Owner are outside Polyphony"
security:
  - "Given a Forget me call that does not come from Fermata's binding with valid claims, when received, then it is refused"
  - "Given an erased Subject, when the D1 tables are searched, then no row holds their SubjectId or anything they wrote"
  - "Given the purge fails partway, when it runs again, then it finishes the work and deletes nothing that wasn't due"
tasks:
  - purge Cron Trigger
  - forget(subject) entrypoint as FU-093 defines it
---

## Intent
Keep what strangers wrote only as long as it's useful, and let any of them erase it in the same step that erases the rest of their data.

## Out of scope
The Forget me page itself (FER-0010).
