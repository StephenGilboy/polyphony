---
id: ANT-0007
context: Contact
epic: ANT
title: Retention, the daily purge and Antiphon's side of Forget me
type: edge
wave: null   # after ANT-0003
branch: story/ANT-0007-retention-and-forget
model_tier: top
paths:
  - edge/workers/motif-antiphon/**
depends_on: [ANT-0003]
decisions: [D-04, D-39, D-99]
blocked_by_oq: []
acceptance:
  - "Given Messages past antiphon-core's retention schedule, when the daily Cron Trigger runs, then they and their Triage results and Notification records are deleted, and the run logs counts only"
  - "Given a forget(subject) request signed by Fermata's key (FU-093, D-99), when it reaches Antiphon over its binding, then every Message, Known or Blocked row and change record for that Subject is deleted, and the answer says how many"
  - "Antiphon's privacy wording for the sign-in page's note (D-39) says what is kept, for how long, and that emails already sent to the Owner are outside Polyphony"
security:
  - "Given a forget request that is unsigned, signed by another key (Cadence's claim key included), expired or replayed, when received, then it is refused and nothing is deleted"
  - "Given an erased Subject, when the D1 tables are searched, then no row holds their SubjectId or anything they wrote"
  - "Given the purge fails partway, when it runs again, then it finishes the work and deletes nothing that wasn't due"
tasks:
  - purge Cron Trigger
  - forget(subject) entrypoint and its signature check; if FU-093's Counterpoint request type hasn't landed, the plan says whether to build it here or wait
---

## Intent
Keep what strangers wrote only as long as it's useful, and let any of them erase it in the same step that erases the rest of their data.

## Out of scope
The Forget me page itself (FER-0010) and Fermata's side of the fan-out (FU-093).
