---
group: "2026-12-07 Antiphon intake forms"
---

### D-101 Fit hints: the Owner's rules on Field answers can tag a Message and suggest its Priority, never above its cap [PROPOSED 2026-12-07; amends D-93; supersedes FU-097]
- A Category may carry **Fit hints**: simple rules the Owner sets on its Fields, such as a whole number or money range at least or at most a value, a choice in a set, or a yes or no. A Message whose answers meet a hint gets the hint's Tag (say `fits`) and may have its suggested Priority raised to the hint's level.
- Hints are pure `antiphon-core` functions over checked values, run before the model; the model never sees the thresholds. The Priority in effect is still at most the sender's cap (D-93): a first-time sender who meets every hint is still Normal, and the Tag tells Stephen at a glance in the digest.
- Thresholds live with the forms in the Owner's Vocabulary, never in the repo or a log, and are never returned to a visitor, so nobody learns what to claim.
*Why:* the structure the forms collect is only useful if it sorts Messages without Stephen reading each one; doing it with his own rules over checked numbers is exact and can't be injected, where asking the model to judge fit could be.
