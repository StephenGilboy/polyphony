---
id: FU-790
picked_up_by: "The Owner's call, then a fix PR"
status: "open"
---

Dec 19 security review: Fugue's check for secrets in link URLs knows only a few named key shapes, so other providers' keys in a link query would publish. The Owner chose broad checks everywhere (Dec 19); confirm that covers link URLs, then widen the check (a generic high-entropy token rule, with tests).
