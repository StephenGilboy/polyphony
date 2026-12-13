---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-269 The Sign-in mail [PROPOSED 2026-12-11; written by FER-0003; closes OQ-04 for Fermata; applies D-46, D-06, D-104]
- Fermata mails a Sign-in link through Cloudflare Email Service's `send_email` binding (`SIGN_IN_MAIL`), from the sender in deploy config (`SIGN_IN_SENDER`, never in the repo). The binding's `allowed_sender_addresses` holds that one address. Staging sends from its own host (D-281).
- The mail is plain text with a fixed subject naming the site (`SITE_NAME`): the link, how long it works, and what to do if you didn't ask. It names no client, Scope or IP; the consent screen shows those.
- An email holding a control character (CR, LF, NUL or any C0 or C1 control) is refused on the form before anything is checked or built, and isn't echoed back. The message builder refuses one in any part too.
- On staging, only two addresses get a link: staging's capture address (`MAIL_CAPTURE_ADDRESS`, the deploy fills it from staging's state as it does for the capture Worker) and the Owner's (`OWNER_EMAIL`, the secret Fermata already holds). Any other gets nothing and the same answer (D-46). A capture address outside staging is a configuration error.
- The send runs in `waitUntil` after the answer, so the page, its status and its timing are the same whether the mail was allowed, limited, sent or failed. A failed send logs only Email Service's `E_*` code.
- A missing or malformed sender, capture address (on staging) or binding answers 503 on the form with a line naming the setting, and leaves OAuth untouched.
*Why:* the default in OQ-04 is Cloudflare's own service (D-02 first choice), and keeping the send off the answer path is what keeps enumeration closed (security 3).
*Alternatives:* a third-party mail API (a new secret and vendor); sending before answering (timing tells whether a mail went out); an HTML mail (more to escape, nothing gained for one link).
