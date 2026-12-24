---
id: FU-921
picked_up_by: "Its own fix PR"
status: "done (fix PR: Overture's catch-all route, D-425, with live checks)"
---

On production `/?fbclid=1`, `/terms?a=1` and every other page on an exact route answer the origin's 522: Cloudflare matches a route against the whole URL, query string included, so an exact route misses it. Facebook, newsletters and ads add such parameters to shared links. D-44 accepted the gap for links Polyphony publishes; the review of #527 found that it reaches real visitors. Overture takes the rest of the host with one `HOST/*` route, and the live checks ask every page again with a query string.
