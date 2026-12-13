---
group: "2026-12-12 Owner TOTP (FER-0007)"
---

### D-331 Owner alerts go only to OWNER_EMAIL, with an hourly digest cron, and the Owner's link cap is per asking browser [PROPOSED 2026-12-12; written by FER-0007; amends D-34 (link cap DECIDED 2026-12-12 by Stephen, card: "Cap per asking browser"); applies D-06, D-266, D-268]
- **Alerts.** Sent through the Sign-in mail binding to `OWNER_EMAIL` only; no other recipient can be named. They carry the client's name labelled as its own words, its redirect host, the Scopes, the time, the country and the browser family, and never a code, secret or SubjectId. The client name stays out of the Subject line.
- **At once vs digest.** The first hold in each 24-hour window and the entry into the hourly lockout alert at once. Later holds and attempts during the lockout go into that window's single digest.
- **Cron.** An hourly Cron Trigger on Fermata sends due digests, claiming each with a guarded update before sending (a failed send releases the claim for the next run), and ends stale Pending owner grants. Overlapping runs send one digest and end each pending once.
- **Owner link cap (amends D-34).** A new Sign-in link for the Owner's address sends nothing while an unused, unexpired link for it exists from the same browser, keyed on the sign-in cookie's hash, in the same guarded insert as D-268's count. Another browser's link never blocks the Owner's; D-268's per-address count bounds mail across browsers.
*Why:* a restricted mail binding would publish the Owner's address in `wrangler.jsonc` (D-06); an alert for every lockout attempt would let an inbox holder pair every link with a mail; D-34's cap as written let anyone block the Owner's sign-in from their own browser.
*Alternatives:* a lazy digest on the next request (may never send); D-34's cap as written (an anonymous lever on the Owner's sign-in); no cap (relies on D-268 alone).
