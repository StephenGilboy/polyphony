---
id: FU-909
picked_up_by: "Its own fix PR"
status: "done (fix PR: Overture answers /robots.txt itself, on both hosts)"
---

Nothing serves `/robots.txt` on production, so it answers the origin's 522. A crawler may read a server error there as "stay away from the whole site" (RFC 9309, 2.3.1.4), so search engines may not list the home page. Overture answers it with fixed text following D-119: the Content Signals, everyone allowed, and the training crawlers asked to stay away. It asks no binding, so it answers the same in Lockdown and with Fugue away, and the live checks compare the whole body. Found by the FUG-0010 plan (Dec 23), whose config member and `Sitemap:` line stay with that story.
