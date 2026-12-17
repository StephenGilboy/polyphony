---
id: FU-740
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

CAD-0005 (first production run, 2026-12-16): Overture answers 503 "This site is not configured yet." on every path until its whole site config is delivered (FU-480, never built), including `/connect/assets/*`. Fermata's pages load the page shell from there (D-261), so in production and on staging they rendered without their styles and scripts. Serve the named page-shell assets over https before the site config is checked, with the security headers and no HSTS (as the refusal); every other path still answers 503 until the config is there.
