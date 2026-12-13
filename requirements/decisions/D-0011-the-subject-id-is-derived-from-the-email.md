---
group: ""
---

### D-11 The Subject id is derived from the email; the email stays in Fermata [PROPOSED 2026-12-06]
`SubjectId = HMAC-SHA256(pepper, normalised email)`, base64url. Tokens, claims, Motif storage and logs carry only the SubjectId. Fermata's own store keeps the email (needed to send links and for the Owner's view of Grants). Normalisation: trim, lowercase the whole address; no plus-tag or dot stripping.
*Why:* Motifs never need an email, so they never get one; the open-source code can't be used to reverse a SubjectId without the pepper.
