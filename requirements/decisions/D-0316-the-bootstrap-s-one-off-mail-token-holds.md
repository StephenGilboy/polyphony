---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-316 The bootstrap's one-off mail token holds Email Sending Write on the account [PROPOSED 2026-12-11; written by the wave 1 build thread after the Owner's bootstrap run; amends D-281's "on the zone" for Email Sending Write]
- The one-off token `polyphony-bootstrap-email-staging` holds Zone Settings Write on the zone, as before, and Email Sending Write on the account: Cloudflare offers no zone-scoped permission group by that name (the bootstrap's pre-flight found none on Dec 11, 2026, and refused before any write). It still lives a day and is deleted in the same run, and no CI token holds either permission.
- When a permission has no group at its scope, the pre-flight now also says where Cloudflare does offer it, or that it offers no group by that name, so one run says what to fix.
*Why:* D-281's least-privilege intent holds: the token reaches Email Sending only for the minutes the bootstrap runs. The account scope is the narrowest Cloudflare offers for that permission. Accepted risk: for its one day, the token can use Email Sending on every domain in the account, production's included (send mail, edit suppressions, onboard subdomains). That the group exists only at account scope is inferred from the Dec 11 pre-flight and the API docs; Cloudflare's permissions reference doesn't say it.
*Alternatives:* onboarding the sending subdomain by hand in the dashboard (against "nothing by hand"); widening CI's staging token (D-281 rejected it).
