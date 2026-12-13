---
group: "2026-12-07 Gap review"
---

### D-143 A privacy notice and terms of use before anything public collects personal data [PROPOSED 2026-12-07; extends D-39 and D-99; amends D-80's and D-44's path lists]
- Overture serves `/privacy` and `/terms` (exact routes, added to D-44's table), each with a Markdown twin. Fermata's sign-in privacy note (D-39) links to `/privacy`.
- **The privacy notice** says, per Motif that is live: what is collected, why, how long it is kept (generated from the same retention config the code enforces, so they can't disagree), who processes it (Cloudflare, including Workers AI and email sending), that nothing is sold or used for ads, how to see and delete your data (Forget me, D-39), and how to reach the Owner (Antiphon, no email address on the page). The Owner's name and jurisdiction come from config (D-104).
- **The terms** are short: what the service is, acceptable use (no abuse, no automated flooding, no attempts to break in outside the security policy), that answers are provided as-is with no warranty, the content licence (D-119, D-130), and that terms may change with the date shown.
- **Before collection.** No Motif or page that collects personal data from the public (Fermata's sign-in, Antiphon, Fugue's Responses, the chat) reaches production until both pages are live there.
- **Reviewed by a person once.** The generated text is read by the Owner before the first production deploy that needs it; it is not legal advice, and the Owner may have it reviewed.
*Why:* Antiphon and Fugue collect strangers' words and contact details, and Fermata collects emails; people deserve to know what happens to them, and a public site that collects data without saying so is a visible defect.
