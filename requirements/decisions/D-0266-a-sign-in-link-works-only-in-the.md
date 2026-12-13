---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-266 A Sign-in link works only in the browser that asked [DECIDED 2026-12-10 by Stephen (card: "Reverse, go with A"); written by FER-0003; fills in D-34's Sign-in link and D-240's link record]
- Asking for a link sets `__Host-fermata-sign-in` (32 random bytes; `Secure; HttpOnly; SameSite=Lax; Path=/`; `Max-Age` the Sign-in link's lifetime, D-240, so it lasts exactly as long as the link it binds, and each new request in that browser renews it). The link's record keeps that cookie's keyed hash beside the token's, and the authorize query the link resumes (`sign_in_link_requests`, migration 0004).
- Both are HMAC-SHA-256 under the Worker secret `SIGN_IN_LINK_KEY`, which the deploy makes once per environment (secrets manifest `random32`) and nobody sees. Neither raw value is stored or logged.
- Opening a link only reads it. In the browser that asked, a usable link shows the consent screen, a used one says so and offers the sign-in form again with the email kept, and an expired one says it expired. In any other browser, a usable link says to open it where it was asked for, and nothing is consumed; a used, expired or unknown one shows the same generic start-again page.
- Approve or Deny is a same-origin POST (Origin, or Sec-Fetch-Site without one). It consumes the link in one guarded update that names the cookie's hash, then resumes the stored authorization through the library, which validates the client, its redirect URI and PKCE again.
*Why:* someone who starts an authorization for their own client and types another person's address must never receive a Grant when that person clicks the mail (the story's security line 2). A link bound to the asking browser closes that; consent alone can be clicked through.
*Alternatives:* any browser, with a prominent "did you start this?" line on the consent screen (a phished click still grants). Stephen chose binding, accepting that a link asked for on a laptop doesn't work on a phone.
