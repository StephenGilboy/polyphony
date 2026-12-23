---
id: FU-903
picked_up_by: "Platform backlog"
status: "open"
---

FER-0014: on staging, Overture relies on its routes sitting behind Cloudflare Access and doesn't check `Cf-Access-Jwt-Assertion` itself, unlike Cadence, the mail capture and (with FER-0014) Fermata. B19 doesn't say so today; FER-0014 corrects the row. Nothing reaches Overture around Access now, so this is defence in depth. Its pages are public in production, but staging's chat can spend model money. Use the shared gate (`@polyphony/access-gate`).
