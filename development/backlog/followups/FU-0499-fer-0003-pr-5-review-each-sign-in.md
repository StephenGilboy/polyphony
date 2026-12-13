---
id: FU-499
picked_up_by: "With Fermata's revocation endpoint (FER-0006)"
status: "open"
---

FER-0003 PR 5 review: each sign-in replay leaves a live Visitor Grant (its refresh token lives until the Grant ends). Revoke it at the end of the run through Fermata's revocation, once Fermata serves one, and check the token is then refused.
