---
group: "2026-12-23 A code for every app the Owner connects (FER-0018)"
---

### D-443 Every app the Owner connects waits for a code from the authenticator, whatever it asks for [DECIDED 2026-12-23 by Stephen; mechanics PROPOSED; written by FER-0018; answers OQ-25; replaces D-34's "Public scopes are unaffected"; amends D-34's alert cap, D-195 and D-331]
- **The rule.** An authorization for the Owner's Subject that isn't refused is always held for a code, also when it holds only Public Scopes. A Visitor's sign-in doesn't change. The rest of D-34 stands: a refresh asks for no code, a hold touches no live Grant, and only one hold waits at a time.
- **D-195.** A request from the Owner that names no Scope still gets the Public scope set, but now it takes a code.
- **Alerts (amends D-34 and D-331).** A hold's alert is mailed at once while at most one other hold from the last 24 hours got no right code. From the third such hold, alerts go to the digest. A finished sign-in never delays an alert.
- **Without an authenticator** the Owner can't connect any app (`access_denied`, D-330).

*Why:* someone who can open the Owner's inbox can then connect nothing, and nobody has to work out which Scopes need a code.
*Accepted costs:* a code and an alert mail for each app each week; one app at a time; after two sign-ins without a right code in a day, later alerts can come up to a day late; and five wrong codes within an hour stop every new connection for a while. If someone else has the inbox, that can last until it is secured, and for up to two hours more. No code is needed on the way back.
*Alternatives:* a code only for a Private Scope, as D-34 had it (the inbox alone can still connect an app); a code only for named apps or Scopes (more rules to remember for the same work).
