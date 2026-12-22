---
id: FUG-0010
context: Site
epic: FUG
title: Overture's reading pages, feeds and robots.txt
type: edge
wave: null   # after FUG-0012, OVT-0007 and OVT-0008
branch: story/FUG-0010-reading-pages
model_tier: top
paths:
  - edge/workers/overture/**
  - infra/**
depends_on: [FUG-0012, OVT-0007, OVT-0008, OVT-0010, CAD-0011]
decisions: [D-381, D-382, D-384, D-14, D-80, D-83, D-86, D-88, D-111, D-113, D-116, D-117, D-119, D-120, D-121, D-123]
blocked_by_oq: []
acceptance:
  - "Overture serves /posts, /posts/<slug>, /notes, /feed.xml and /feed.json from fugue.latest and fugue.read through FUG-0012's read-only PublicChat method"
  - "Every page has a Markdown twin for Accept text/markdown and at .md, built from the same page model"
  - "A post page shows the Post, its Polls with counts, Reaction counts and featured Responses labelled as readers' words, and offers 'Answer with your agent' and 'No agent? Answer in the chat'; there is no comment form"
  - "Reaction and Vote buttons send through FUG-0012's click-only PublicChat path after a Turnstile check, and pages show the verified and web tallies apart"
  - "Pages and feeds carry the Content licence (rel=license, the feeds' rights element)"
  - "/robots.txt carries Content Signals search=yes, ai-input=yes, ai-train=no, and disallows known AI-training crawlers"
  - "Pages use Overture's chosen look (D-88), meet WCAG 2.2 AA with axe, and work at a phone width in light and dark"
  - "Pages are cached at the edge for the configured time; an unpublished Post is gone within it"
  - "every reading page is in Overture's page registry and passes the a11y testkit; Reaction and Vote buttons say their state in text (pressed or not) and their counts, and the answer-with-your-agent block is reachable from the post's heading by keyboard"
  - "Zone settings for AI crawler blocking and the managed robots.txt are set by OpenTofu where they fit D-119 (moved from FUG-0011)"
security:
  - "Given a Post or featured Response containing markup, when rendered, then it is escaped text built by pure functions (D-86, B16)"
  - "Given a request to Overture's pages, when served, then no inline script or style is needed and the CSP forbids them"
  - "Given a Reaction or Vote posted from another origin, without a fresh Turnstile token, or without the chat session cookie, when received, then it is refused"
  - "Given the read-only method, when asked for any Tool but fugue.latest or fugue.read, then Cadence refuses it"
tasks:
  - page models and renderers for list, post, notes and feeds
  - robots.txt and the route rows for INFRA-0001's table
---

## Intent
Make every Post a page people can share and search engines can find, and make answering it one step into an agent or the chat, never a comment box.

## Notes
- 2026-12-19 (D-381, D-382): these pages are built on OVT-0010's composer, with `fugue.latest` and `fugue.read` as Panel kinds read through CAD-0011's page read (which replaces FUG-0012's read-only reader), and they fail by parts as D-384 says.
- 2026-12-22 (OVT-0010, closes FU-352): the Markdown twins are written by Overture, from the same checked model as the HTML. Fugue sends no Markdown for them, and `textMarkdown` isn't used. This story gives a Post's title in `fugue.latest` its link.

## Out of scope
The chat's send card form for Responses (FU-171's Overture side, with the OVT chat stories), Cloudflare zone bot settings (FUG-0011).
