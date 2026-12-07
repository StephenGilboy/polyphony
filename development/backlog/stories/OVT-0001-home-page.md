---
id: OVT-0001
context: Site
epic: OVT
title: Overture Worker, the home page and Markdown twins
type: edge
wave: null   # after INFRA-0001 and INFRA-0003
branch: story/OVT-0001-home
model_tier: top
paths:
  - edge/workers/overture/**
depends_on: [INFRA-0001, INFRA-0003, ACC-0001]
decisions: [D-06, D-14, D-24, D-27, D-30, D-32, D-35, D-40, D-46, D-80, D-86, D-87, D-88, D-120, D-121, D-124]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /, then the page leads with what this is, then the MCP URL with a copy button and the chat offered beside it as the no-install option, then how to add it to an agent, what an agent can ask and how the lockdown works, in that order (D-80)"
  - "Given a request for / with Accept text/markdown, or for /index.md, then the Markdown twin says the same things as the HTML, built from the same page model"
  - "responses that depend on Accept carry Vary: Accept, so a cache never gives Markdown to a browser or HTML to an agent"
  - "Given JavaScript is off, when a visitor reads / and copies the URL by hand, then nothing is missing but the copy button"
  - "the MCP URL and the links to the rest of the host come from environment config, so staging shows staging's URL"
  - "every response carries the headers from one security-headers module: a CSP with no inline script or style, frame-ancestors none, HSTS, nosniff, a strict referrer policy and a narrow permissions policy"
  - "the page renders in light and dark from the system setting, from colour tokens in one stylesheet, and every text and background pairing has a contrast test at WCAG AA"
  - "Given a visitor picks an accent from the fixed set, then every page uses it in light and dark, it persists in that browser only, and with storage or JavaScript off the default accent is used (D-88)"
  - "the e2e suite runs axe on / in light and dark and at phone width, with no rule disabled"
  - "the stylesheet is served at a stable Overture path that Fermata's pages can link (D-87)"
  - "wrangler.jsonc has workers_dev false, no routes at the top level, and in env.staging and env.production routes for exactly Overture's paths from INFRA-0001's table"
  - "src/domain holds the page models and pure render functions to HTML and Markdown; src/shell holds only request handling and assets"
  - "the page passes the a11y testkit (D-121): axe in every mode, the keyboard walk with a skip link first, reflow at 320 px, text spacing and 200% text, 44 px targets, no motion under reduced motion, and forced colours"
  - "the token stylesheet's contrast table covers every pairing for light, dark and every accent, including the focus indicator in the style Stephen picks from the design board (D-124)"
  - "type is sized in rem and the copy button's confirmation is announced through a polite status, not only shown"
  - "the page registry lists / so the testkit checks it, and the Markdown twin keeps the HTML's heading order"
security:
  - "Given a request to any path Overture doesn't own that still reaches it, when it arrives, then 404 with no detail, and the route check proves / catches no other path"
  - "Given a config value with markup or a non-https link, when a page renders, then it is escaped text and the link isn't live"
  - "Given a request with a crafted Host or X-Forwarded-Host header, when a page renders, then no URL on the page comes from a request header"
  - "Given another site framing the page, then the browser refuses (frame-ancestors none)"
  - "Given a production build, when it is inspected, then no test fixture, preview banner or source map is served"
  - "Given any page outside /chat, then the response sets no cookie"
  - "Given a stored accent value that isn't one of the fixed set, then it is ignored and the default used, so storage can't inject a colour or CSS"
tasks:
  - scaffold edge/workers/overture with src/domain (page models, render to HTML and Markdown, escaping) and src/shell (fetch handler, static assets, headers)
  - translate the approved design board into the token stylesheet and the home page model
  - copy button as an external ES module, progressive enhancement only
  - Vitest Workers pool for routing, headers and content negotiation; Playwright plus axe for the page, light, dark, phone width
---

## Intent
Give visitors and their agents a front door that says what this is and gets their own agent connected in under a minute, with the lockdown explained up front, so the first impression is "connect your agent", not "read a website".

## Interface
Routes from INFRA-0001's table plus D-80's rows. `GET /`, `GET /index.md` (and `Accept: text/markdown`), `GET /connect/assets/*` for the stylesheet and scripts (exact path settled by the plan).

## Notes
- The design board Stephen approves (D-88) is the reference for layout and look; the plan records the choice in words.
- Home page copy is Stephen's to approve in the PR; facts about him come from Tonic at runtime only on the chat, never hard-coded here beyond his name and the one-line description.
- B11 is added to the threat model by OVT-0005; this story adds no chat and sets no cookie.

## Out of scope
The connection page's detail (OVT-0004), discovery documents (OVT-0002), the chat (OVT-0005, OVT-0006), deployment beyond local and tests (OVT-0007).
