---
group: "2026-12-23 The contact inbox (ANT-0006, ANT-0007)"
---

### D-448 Spam is kept 30 days from when it was judged [PROPOSED 2026-12-23; written by ANT-0007; amends D-99's spam and "not handled" rows]
- The 30 days start when a Message's Priority in effect becomes Spam, by Triage or by the Owner, and never run past the date it would have gone anyway. A Message handled and then taken back is kept for the later of a year from arrival and 180 days from being handled, which amends the "not handled" row too. That is about 18 months if it is handled once; each time the Owner marks it handled again, a new 180 days starts. Records of changed Marks are kept a year.
*Why:* counted from arrival, correcting an older Message to Spam would delete it the same night, with no way back, and so would reopening an old handled one.
*Alternatives:* count from arrival and warn in the Tool's answer.
