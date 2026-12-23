---
id: FU-925
picked_up_by: "A Fermata page story, after ACC-0005"
status: "open"
---

Fermata's sign-in and Grants pages have their own footer, so they won't link to `/accessibility` when ACC-0005 adds the link to every Overture page. Someone who is stuck at sign-in, at Cloudflare's check for example, needs that page most. Add the link in the same place on each of Fermata's pages (3.2.6), built from the configured origin and never from a request header, and refresh their ARIA snapshots. Found by ACC-0005's plan.
