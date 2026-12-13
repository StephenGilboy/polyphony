---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-281 Staging's mail routing is switched on by the bootstrap, once; OpenTofu owns only the rule [DECIDED 2026-12-10 by Stephen (card: "Bootstrap enables it once"); written by INFRA-0007; amends D-280's Alternatives line on where Email Routing lives, and D-47 for these two settings]
- The bootstrap, with the Owner's token, enables Email Routing's DNS and onboards Email Sending on staging's host once, through a one-off token (Zone Settings Write and Email Sending Write on the zone, a day's expiry) that it deletes in the same run. It refuses while Email Routing is off on the apex (the apex is the Owner's email-domain onboarding, FU-135), and records the host as staging's `POLYPHONY_STAGING_MAIL_HOST` so a re-run skips it.
- CI's tokens are not widened: Zone Settings Write on the shared zone (D-47) would reach production's settings too.
- OpenTofu (staging root only) makes the one literal routing rule, the capture address to the capture Worker, with the Email Routing Rules Write the staging deploy token already has, and only once the account lists that Worker.
*Why:* least privilege for CI on a zone shared with production, with the one-time setting still made by code, not by hand.
*Alternatives:* widen CI's staging token with Zone Settings Write and Email Sending Write (reaches production on the shared zone); a dashboard step by hand (against "no manual steps").
