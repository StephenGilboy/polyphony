---
id: OVT-0017
context: Site
epic: OVT
title: The home page welcomes newcomers, with three ways in
type: edge
wave: null   # after the Owner's current work; PRs 1 to 5 of OVT-0011 are on main
branch: story/OVT-0017-home-page-for-newcomers
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/site-shell/asset-manifest.json
  - development/live/overture/**
  - development/live/production/**
  - development/runbooks/home-page.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [OVT-0010, FUG-0014]
decisions: [D-455, D-80, D-383, D-384, D-402, D-88, D-120, D-121]
blocked_by_oq: []
acceptance:
  - "Given a home Page whose first thing is a level 2 heading, when / is asked for, then that heading is the page's one h1, the site's name stands above it, and the Page's first paragraph follows as the lead"
  - "Given a home Page that starts with anything else, or no home Page, then / keeps the site's name as its h1, as today"
  - "Given two or more sections in a row that each hold one paragraph of words and then one button, then the HTML shows them side by side as doors on a wide screen and one under the other on a phone, with the first door's button the filled one"
  - "In the Markdown twin and for a screen reader, each door stays a section with its own heading, its words and its link, in the Page's order"
  - "Given a Page that places the MCP URL and not the chat, then the chat's line stands in that same section, and no panel is left beside the introduction"
  - "The connect section says what to do in words for someone who has never heard of MCP, and names MCP once with what it is"
  - "The site's numbers say what they count in everyday words"
  - "Given a Panel written after the doors, such as fugue.latest, then it shows under them at full width and the doors stay as they are"
  - "A visitor can go from / to a plain page about the Owner's work, and read it whole, without the chat, an AI app or JavaScript"
  - "The words of / and of the plain page are published on staging first, and on production only after the Owner has read them there and said yes; the plain page goes first, so no door leads nowhere"
  - "A live check on staging and production asks for every link on / that points at the site itself, and each answers 200"
security:
  - "Given a headline or a door holding markup, a bare address or hidden characters, when rendered, then it is escaped text, and the twin makes no link of the address"
  - "Given a Page whose doors link to a place the site config doesn't name, then there is no button and no door, only the words with the real host beside them"
  - "Given a Panel dropped before, between or after the doors or the headline, then / is byte-identical to the same Page written without it"
  - "Given Lockdown on, Fugue Disabled, or neither known, then no headline and no door of the Page shows, and the Spine's connect section and chat link do"
tasks:
  - "PR 1: the Spine's words, the number labels, and the chat's line beside the MCP URL"
  - "PR 2: the headline and the doors"
  - "PR 3: the live check, the runbook's drafts, then both Pages published on staging and on production"
---

## Intent
Someone who has never heard of MCP understands within a few seconds whose site this is and what they can do here, and picks a way in: ask in the chat, bring their own AI app, or just read. AI is an invitation. The plain way of reading the site is always there and never second-rate (D-455, chosen by Stephen on 2026-12-25).

## Notes
- **Chosen by Stephen on 2026-12-25:** three doors, in the voice of the first wording ("C1"), with its headline reworded so that reading is as welcome as asking. Which of the three rewordings is his to pick; the build doesn't depend on it, because the words live in Fugue.
- **The Four Principles are his words** and are never reworded.
- **OVT-0011's production home Page** is this story's: its words changed before the first one was published there.
- **OVT-0016** takes each page's description from its first paragraph and its title from the Page's title. So the paragraph under the headline can stand alone, in about 155 characters, and the home Page's title stays the site's name.
- Board (private): https://claude.ai/artifact/WKK4zAcZgu7MZ6wzr4nr3y

## Out of scope
A menu, a list of all pages, and "latest" Panels from other Motifs (OVT-0018). Panels for roles, skills and projects (FU-861). The chat page's own words. A question on `/` that opens the chat filled in.
