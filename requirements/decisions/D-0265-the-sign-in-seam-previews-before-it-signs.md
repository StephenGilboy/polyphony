---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-265 The sign-in seam previews before it signs in [PROPOSED 2026-12-10; written by FER-0003; amends D-255's sign-in seam and its routes line]
- `/oauth/authorize` gives the sign-in seam `preview(email)`: the SubjectId and the Scopes Counterpoint would grant, decided with nothing written. The consent screen shows exactly those Scopes.
- The seam answers `Signed` (the person approved; only then is the Subject recorded and the authorization completed), `Denied` (the client is told `access_denied`, with `state` and `iss`), or a response to send as it is.
- The Sign-in link gets its own short path, `/oauth/link/<token>`, so the mailed URL never carries the OAuth query. Opening it only reads; Approve or Deny consumes it; every step re-validates the stored authorize query through the library (FER-0003 PR 2).
*Why:* the story asks the consent screen to show the Scopes that will actually be granted, and FER-0004's seam decided them only after `Signed`; a mail scanner's GET must never use a link up.
*Alternatives:* decide after consent and show the requested Scopes (the screen could promise what isn't granted); consume on GET (scanners would use links up).
