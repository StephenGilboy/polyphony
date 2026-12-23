---
group: "2026-12-23 Reading pages (FUG-0010)"
---

### D-440 robots.txt is Overture's own file, and Cloudflare's managed one stays off [PROPOSED 2026-12-23; written by FUG-0010; amends D-119's crawler line]
- **One author.** Overture answers `/robots.txt` itself (FU-909). Cloudflare's managed file is put in front of the origin's and carries its own signals, which repeat or contradict D-119's, so it stays off. The live checks compare the whole body and fail if anything adds to it.
- **It never fails.** It needs no Motif and no config; a 5xx there tells a crawler to stay away from the whole site (RFC 9309, 2.3.1.4). It names the Atom feed as its sitemap only while the feeds are offered.
- **Not yet:** a line for a part of the host Overture doesn't own, which D-117 says comes through config, waits in FU-485. Blocking training crawlers on the zone is FU-932.
*Why:* two files in one say two things, and the one we don't write can change without us.
*Alternatives:* the managed file alone (its signals aren't D-119's); both together.
