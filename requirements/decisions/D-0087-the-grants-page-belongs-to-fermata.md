---
group: "2026-12-06 Overture"
---

### D-87 The Grants page belongs to Fermata [PROPOSED 2026-12-06; refines V3 and the OVT outline]
Seeing and revoking your own Grants (V3, O2) needs the email sign-in session, which only Fermata has. So FER-0005 serves the page under Fermata's paths, and Overture links to it from `/` and `/connect`. Fermata's pages use Overture's stylesheet and tokens, served at an Overture path on the same origin, so the site looks like one site without the two Workers sharing code or cookies.
*Why:* a page that shows Grants should live with the session that proves whose they are; splitting it would mean passing Fermata's session to another Worker.
