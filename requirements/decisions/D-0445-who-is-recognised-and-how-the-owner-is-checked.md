---
group: "2026-12-23 The contact inbox (ANT-0006, ANT-0007)"
---

### D-445 Who is Recognised, and how the Owner is checked [PROPOSED 2026-12-23; written by ANT-0006; amends D-93's Recognised sender and D-96's first bullet]
- A handled Message makes its sender Recognised only while its Priority in effect isn't Spam. The Owner's SubjectId is a plain deploy variable, as in the other Motifs, not a secret; with none set, every Owner Tool refuses.
*Why:* tidying spam away must not raise the spammer's cap; and the SubjectId is a name, not a credential.
*Alternatives:* tell the Owner never to mark spam handled; keep it as a secret, which protects nothing more.
