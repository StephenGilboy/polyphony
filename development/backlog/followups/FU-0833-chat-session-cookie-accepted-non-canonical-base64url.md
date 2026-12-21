---
id: FU-833
picked_up_by: "Its own fix PR"
status: "done (fix PR: the cookie reader takes only canonical base64url)"
---

OVT-0007 (2026-12-21): deploy run 50707777811 (0c526fe) failed `staging-live` on `overture.chat-refusals`, "tampered cookie: 200 none"; the run before passed. The check tampers a real session cookie by changing the mac's last character, "A" to "B" when it ends in "A". A 32-byte mac is 43 base64url characters whose last one carries 2 unused bits, and `atob` ignores them, so "A" and "B" decode to the same bytes and the HMAC verifies. A canonical mac ends in "A" one time in 16, which is the flake. The id (16 bytes, 22 characters) has the same gap with 4 unused bits, though the mac covers the id's text, so a changed id never verifies.

Not a forgery: only someone already holding a valid cookie could spell it up to four ways, all naming the same session id, so ChatGuard's per-session counts (keyed by id) are unchanged. The fix makes `sessionCookieOf` read only the canonical spelling (last-character classes, as Fermata's `sealed.ts` already does for its key), with tests in Overture's domain and shell suites. Done when merged and `overture.chat-refusals` stays green on staging.
