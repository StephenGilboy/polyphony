---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-280 Staging's mail capture store [PROPOSED 2026-12-10; written by INFRA-0007; amends D-44's route table with a staging-only row; fills in D-46's "capture store readable only through Access by CI"]
- One capture address on staging's host. Mail is accepted only when the topmost `Authentication-Results` field, from Cloudflare's own receiving server, says DMARC passed for exactly one From address on staging's sending domain; anything else is rejected and nothing is stored.
- Only the Sign-in links that point at staging's own host are kept, with when the message arrived; never the message, its headers or its sender. A message is read once, and one nobody reads is gone after a short retention; the store holds a fixed number of messages at most. It lives in one SQLite-backed Durable Object.
- It answers only through Access, and only CI's service token (its client id, read from staging's state at deploy); the Owner, the owner token and any other service token are refused.
- The route table gains rows that apply to some environments only (`environments`); the capture Worker's one row, `/_mail-capture`, is staging only. `NEVER_PRODUCTION` lists components that never deploy to production whatever the deploy lists say: the environments check refuses routes or placeholders in their `env.production`, and the deploy refuses to put them on production.
*Why:* the live checks must sign in through the real flow (D-46), which means reading the link Fermata mails, without a test-only sign-in path and without the store becoming a way into staging or anyone's mail.
*Alternatives:* D1 or KV (D1 waits on FU-440's id fill; KV has no atomic read-and-delete); R2 (lifecycle rules work in days); Wrangler's `addresses` key for the rule (moves Email Routing out of OpenTofu, D-47); keeping the raw message (far more than tests need); reading mail through the Cloudflare API (staging-live holds no API token).
