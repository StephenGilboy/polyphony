---
id: OVT-0018
context: Site
epic: OVT
title: Visitors find every page from a plain menu, and see what is new
type: edge
wave: null   # not planned yet; after OVT-0002's list of Pages and FUG-0010
branch: story/OVT-0018-finding-the-other-pages
model_tier: top
paths:
  - edge/workers/overture/**
depends_on: [OVT-0002, OVT-0017, FUG-0010]
decisions: [D-455, D-382, D-383, D-120]
blocked_by_oq: []
acceptance:
  - "From any page, a visitor reaches every public page the Owner lists, by links alone: no chat, no AI app and no JavaScript"
  - "Given a page the Owner publishes, unpublishes or keeps off the lists, then the menu follows without a deploy"
  - "Given only one page to show, or nobody who can say which there are, then there is no empty menu, and the fixed pages keep their links"
  - "A home Page can show the latest of a Motif that has something new to list, not only Fugue's Posts and Notes"
security:
  - "Given a page or an item a Viewer may not see, then the menu and the latest Panels hold no trace of it (D-382)"
tasks:
  - "survey, then a plan and a design board with the menu's looks for the Owner to pick from"
---

## Intent
Someone who would rather browse can find everything on the site the ordinary way, and sees what is new without asking. AI may be offered along the way, and is never the only way there (D-455). Idea from Stephen, 2026-12-25; for the backlog, not planned yet.

## Notes
What exists on 2026-12-25:
- D-455 asks that what is public can be reached on plain pages, and names this story as the gap: the first acceptance line closes it.
- `fugue.latest`, the Panel with the newest Posts and Notes, is on `main`. A home Page can hold it today. A Note is the short "thought" kind.
- `/posts` and the feeds are FUG-0010. A list of published Pages for `llms.txt`, and a way to keep a Page off it, are planned in OVT-0002. Nothing puts either in a menu.
- The header's name doesn't link home yet (FU-981). The home page has no header.
- Panels for work history, skills and projects are FU-861. Each new Panel kind is an entry in Counterpoint's closed list and a renderer here (D-382).
- There is no Motif for recipes or the like. Until one exists, a recipe is a Post or a Page.

For the plan to settle: whether the menu lists every Page or only the ones the Owner puts there; its order and names; its look on a phone.

## Out of scope
Search. The connect page (OVT-0004) and the status page (OVT-0012), which bring their own links.
