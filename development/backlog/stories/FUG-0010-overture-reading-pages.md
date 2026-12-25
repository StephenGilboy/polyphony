---
id: FUG-0010
context: Site
epic: FUG
title: Overture's reading pages, feeds and robots.txt
type: edge
wave: null   # after OVT-0011's PR 5, which turns PAGES on
branch: story/FUG-0010-reading-pages
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/site-shell/asset-manifest.json
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - development/scripts/environments/**
  - development/scripts/infra/**
  - development/scripts/tests/**
  - development/live/overture/**
  - development/live/production/**
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [OVT-0010, OVT-0011, CAD-0011, FUG-0011]
decisions: [D-438, D-439, D-440, D-381, D-382, D-384, D-395, D-402, D-14, D-80, D-83, D-86, D-88, D-111, D-116, D-117, D-119, D-120, D-121, D-123, D-130, D-375]
blocked_by_oq: []
acceptance:
  - "Overture serves /posts, /posts/<slug>, /feed.xml and /feed.json from fugue.latest and fugue.read through CAD-0011's page read"
  - "Every page has a Markdown twin for Accept text/markdown and at .md, built from the same page model"
  - "A Post page shows the Post, a Poll or Prompt as text, and a sentence to ask your agent about it, made only of fixed words, the site's origin and the slug; it promises no way to answer, and there is no comment form"
  - "An https link in a Post, or its licence, is live with its host shown; any other is text (D-439)"
  - "Pages and feeds carry the Content licence (rel=license, the feeds' rights element)"
  - "/robots.txt (FU-909) names /feed.xml as its sitemap while the feeds are offered, and answers 200 whatever the config or Fugue says"
  - "Pages use Overture's chosen look (D-88; List A and Post A of the board), meet WCAG 2.2 AA with axe, and work at a phone width in light and dark"
  - "Past the fresh time Fugue is asked first, and its not-found removes the Copy; while Fugue doesn't answer, a Copy may show up to the stale limit (D-402)"
  - "every reading page and state is in Overture's page registry and passes the a11y testkit"
  - "the zone's managed robots.txt is off, and the live check fails if anything adds to Overture's file"
  - "Given any answer in the plan's status table, when a Post page, the list or a feed is asked for, then it answers as the table says: 503 with Retry-After, never an empty feed, when it can't be shown, and 404 only for Fugue's not-found or when the pages aren't offered"
  - "Given nothing was ever published, then /posts says 'Nothing has been published yet.'; given no Post among the items, 'There are no posts in this list right now.'; under a list with Posts, 'These are the newest posts. Older posts keep their address.'"
  - "Given the routes aren't open yet, then no page, twin, head tag, /robots.txt or /llms.txt names a reading page or feed"
  - "both feeds parse, hold their format's required members, and answer 304 to a matching If-None-Match"
  - "FUG-0017 is on production, and Stephen has seen the titles that would appear, before the routes open there"
security:
  - "Given a Post containing markup, when rendered, then it is escaped text built by pure functions (D-86, B16)"
  - "Given a request to Overture's pages, when served, then no inline script or style is needed and the CSP forbids them"
  - "Given a reading page, when it reads, then it asks Cadence only for the Panel kinds fugue.latest and fugue.read"
  - "Given a link in a Post that isn't https, or carries a user name or password, or a hidden character, when rendered, then it is text, in the page and the twin"
  - "Given a title or summary with markup, ]]>, control characters, U+FFFE, U+FFFF or half a surrogate pair, when a feed is made, then both parse and hold it as text only"
  - "Given any Post, then the sentence to copy holds only fixed words, the configured origin and the checked slug"
  - "Given a slug outside Fugue's form or a request with another Host, then it is 404 before any read, and no address on a page or feed ever comes from the Host"
  - "Given Lockdown, a Disabled Fugue or a silent gateway, then no reading page or feed shows a Copy"
  - "Given a draft, an unpublished Post, or an older version of a published one, then no reading page, twin, feed, head tag or header shows its slug, title or words, and its address answers exactly as one that never existed; an unpublished Post or an older version shows only from a Copy, within D-402's bounds, and never while Fugue is Disabled or Lockdown is on or unknown"
tasks:
  - "PR 1: a Post's page, its twin, the link rule, head tags, POSTS_LIVE"
  - "PR 2: the list, its twin, the links in"
  - "PR 3: the feeds and robots.txt's Sitemap line (after #527)"
  - "PR 4: the route rows, live checks, zone check and threat model (Stephen's merge; FUG-0017 on production first)"
---

## Intent
Make every Post a page people can share and search engines can find, with feeds to follow, and put the reader's agent one step away.

## Notes
- 2026-12-19 (D-381, D-382): these pages are built on OVT-0010's composer, with `fugue.latest` and `fugue.read` as Panel kinds read through CAD-0011's page read, and they fail by parts as D-384 says.
- 2026-12-22 (OVT-0010, closes FU-352): the Markdown twins are written by Overture, from the same checked model as the HTML. Fugue sends no Markdown for them, and `textMarkdown` isn't used. This story gives a Post's title in `fugue.latest` its link.
- 2026-12-23 (the plan): answering on the page moved to FUG-0016, the switch that keeps a Post off the lists to FUG-0017, zone crawler blocking to FU-932.
- 2026-12-23: Stephen's picks on the board: dated rows, one column, live https links with the host shown, feeds with a summary and a link. Listing published Posts by default is our reading of his answer about Pages, for him to confirm at the merge (D-438).
- 2026-12-25 (OVT-0016's plan): the head tags go through OVT-0016's `headOf`, so this story's PR 1 waits for OVT-0016's PR 1. The pictures are OVT-0016's, and its PR 3 waits for this story's PR 1. It isn't in `depends_on`, because each story waits for one PR of the other.

## Out of scope
Answering, tallies, featured Responses and `/notes` (FUG-0016). A listing of all Posts (FU-931). The chat's send card form for Responses.
