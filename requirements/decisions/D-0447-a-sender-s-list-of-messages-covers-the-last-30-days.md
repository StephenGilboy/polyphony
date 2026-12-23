---
group: "2026-12-23 The contact inbox (ANT-0006, ANT-0007)"
---

### D-447 A sender's list of Messages covers the last 30 days [PROPOSED 2026-12-23; written by ANT-0007; amends D-91's `my_messages` line and D-99; follows D-377]
- `antiphon.my_messages` lists Messages that arrived within the shortest retention period, whatever became of them. The duplicate window may not be longer.
*Why:* spam is deleted sooner than other Messages, so a longer list would show a sender which of theirs were judged spam.
*Alternatives:* keep a text-free row for a year (keeps more about people for longer); keep spam for a year.
