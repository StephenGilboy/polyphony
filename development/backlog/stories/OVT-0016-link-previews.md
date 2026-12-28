---
id: OVT-0016
context: Site
epic: OVT
title: Every public page says what it is to search engines and link previews
type: edge
wave: null   # after the work in flight; PRs 3 and 4b after FUG-0010 PR 1
branch: story/OVT-0016-link-previews
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/site-shell/asset-manifest.json
  - edge/packages/site-shell/src/index.ts
  - edge/packages/site-shell/test/**
  - development/scripts/lib/binary-allowlist.txt
  - development/live/overture/**
  - development/live/lib/http.mjs
  - development/live/production/**
  - development/scripts/backup/drill/site.mjs
  - development/runbooks/home-page.md
  - development/scripts/tests/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [OVT-0010]
decisions: [D-80, D-86, D-88, D-104, D-382, D-383, D-384, D-402, D-425, D-453]
blocked_by_oq: []
acceptance:
  - "Given any public page answered 200, when it is read, then its head has a title, one canonical address on the configured origin without a query string, and Open Graph's title, type, address and site name"
  - "Given a page whose intro has a paragraph of words, then its description is that paragraph as plain text, cut at a sentence or a word when it is long; given none, as on / with none of the Owner's words, then the page has no description tag at all; a paragraph about the page's state or its list, as on /chat while the chat isn't available, doesn't count as one"
  - "Given a home Page in Slot home, then / takes its title from the Page, never from its headline; given none, then from the site config"
  - "Given the Page in Slot home is read at /pages/<slug>, then its canonical address is /"
  - "Given a Markdown twin, then a Link header names the HTML page as canonical"
  - "Given a page answered 404 or 503, then it has no description, canonical address or preview tag"
  - "Given any public page answered 200, then it names a preview picture of 1200 by 630, with its type, size and words for people who can't see it, and the picture answers as a PNG of that size"
  - "Given a published Post, then its description is its summary, its type is article with its dates, and structured data names its title, dates and author, and its picture only when that shows the Post's own title"
  - "Given a published Post or Page whose title the picture's letters can draw, then its picture shows that title, and an edited title has a picture at a new address; given any other title, then the page names the site's picture"
  - "Given another Owner's config, then every name and host on a picture is that config's, and no picture in the repository holds one; a host or display name that can't be drawn or doesn't fit is left out, and a site name that can't be drawn gives the picture without names"
  - "Given a site config, then the site's own picture is served whatever Lockdown, PAGES or Fugue say, and nothing is read for it"
  - "Given nothing published, then /, /chat, /privacy and /terms still have every tag above from Overture's own words, except that / has a description only while it shows the site config's sentence, and /chat only while the chat is available"
security:
  - "Given a title, summary or paragraph with quotes, markup, a closing script tag or a line break, when a page is made, then every tag and the structured data hold it as text and nothing in the head becomes active"
  - "Given a request with another Host, a forwarding header or a query string, then no address in the head, the Link header or the structured data comes from it"
  - "Given a Panel the Viewer can't see, then the head is byte-identical to that of the page written without it"
  - "Given a draft, an unpublished Post or Page, or an older version, then no tag and no picture shows its title or words, except from a Copy within D-402's bounds, and its picture's address answers exactly as one that never existed"
  - "Given a page that is 404 because its switch is off or Fugue isn't offered, then its picture is the same 404 and nothing is drawn or taken from the picture cache, and with a switch off nothing is read; and no picture with a Post's or Page's title may be reused by a browser or cache without asking again"
  - "Given Lockdown on or unknown, or Fugue Disabled, then no picture with a Post's or Page's title is served, kept ones included"
  - "Given many requests for pictures of slugs that don't exist, then nothing is drawn or stored, and each costs at most the read a page costs"
tasks:
  - "PR 1: title, description, canonical address, Open Graph text and the site's name, on every page there is"
  - "PR 2: the site's picture, the same on every page"
  - "PR 3: what a Post adds: its summary, dates and structured data (after FUG-0010 PR 1)"
  - "PR 4a: the drawing code, and the site's own picture with its name from config (after PR 2)"
  - "PR 4b: pictures with the Post's or Page's own title (after PRs 3 and 4a)"
---

## Intent
When someone shares a page of the site, or finds one in a search, they see what it is, in the Owner's words and with a picture. Blog posts matter most: each is shared and found as itself, not as "the site".

## Notes
- Stephen, 2026-12-25: this is a story to plan, because it must "flow to other pages as well, especially blog posts for SEO visibility and sharing". The build waits for the work already in flight.
- FUG-0010 (reading pages and feeds) and OVT-0002 (discovery) are planned already. The plan says which story builds what.
- OVT-0017 (the home page for newcomers) owns the home page's words and layout.

## Out of scope
The blog's pages, feeds and `Sitemap:` line (FUG-0010). `/llms.txt`, the AI Catalog and the list of Pages (OVT-0002). Uploading pictures to Fugue. Fermata's sign-in and consent pages, which nobody should share.
