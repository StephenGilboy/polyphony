---
group: "2026-12-16 first production deploy (CAD-0005)"
---

### D-368 Polyphony's production root owns one proxied apex record until something else serves the host [PROPOSED 2026-12-16; written by CAD-0005; the Owner chose this on 2026-12-16; amends D-44's "the apex record is not Polyphony's" and D-14's wording, keeps D-14's intent]
- **The record.** The production root creates one proxied `AAAA 100::` record on the production host through `modules/dns`, with `prevent_destroy`. Workers routes need a proxied hostname (D-44), and the apex had none.
- **Only that record.** Polyphony still routes only its own paths (D-14, D-44). The apex's mail records (Email Routing's MX and SPF, `_dmarc`) are not Polyphony's and are never planned or changed. Every path outside Polyphony's routes gets Cloudflare's error until something serves the rest of the host.
- **Handing it over.** When something else serves the host (the Owner's site, or Overture's home page in OVT-0007), that story moves the record out of Polyphony's state or changes its content, in a reviewed plan. It must never be deleted with nothing in its place.
*Why:* nothing else serves the apex, and the Owner prefers no manual steps. A record in code is checked by drift, while one made in the dashboard would not be.
*Alternatives:* the Owner adds the record by hand and the deploy only checks for it (the Owner chose against it on 2026-12-16).
