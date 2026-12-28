---
group: "2026-12-25 Search results and link previews (OVT-0016)"
---

### D-453 A page describes itself with its own words, and Overture draws its preview picture [PROPOSED 2026-12-25; written by OVT-0016; refines D-86; extends D-383]
- **The description** that a search result or a shared link shows is the page's own first paragraph, or a Post's summary. There is no second text to write, in Fugue or in config. A page without such a paragraph has no description.
- **The browser title** of `/` is the home Page's title (extends D-383), not its headline. Until there is a home Page it comes from the site config.
- **Addresses** in the head are built from the configured origin and the route's own path, never from the request.
- **Overture draws every preview picture:** one for the site, and one with the title for each published Post and Page. Fugue holds no pictures. The names on a picture come from config, never from a file in the repository (D-104). Stephen chose the look and the title on each picture on 2026-12-25. A picture is a 404 whenever its page is, and no browser or cache may reuse it without asking again.
- **A block of JSON data is allowed in a page** (refines D-86's "no inline script"). It is `application/ld+json`, which never runs, and is written so that no text can close it. Inline scripts stay refused, and the CSP doesn't change.
*Why:* a shared link should say what the page is, and the tags can't say more than the page does when they are made from the finished page. Nothing extra for the Owner to write means nothing that goes out of date.
*What it costs:* a weak first paragraph makes a weak search result, and the Owner can't tell a search engine something else than the page says. What a search engine or preview service has fetched, no server can take back.
*Alternatives:* a summary field for Pages in Fugue (changes a signed document in two crates; it can come later without undoing this); descriptions in the site config (the Owner's words are leaving it, FU-781); one picture for every page (X and Google both advise against a generic one).
