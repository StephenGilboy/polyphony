# OVT: Overture

The Site context (D-31): the home page, the connection page and the public chat on `stephengilboy.com`. Agents are first class, and AI is an invitation: the home page offers the chat, a visitor's own AI app, and plain pages to read (D-455, which amends D-80).

## Shape (D-80 to D-89)

- **Overture owns `/`, `/connect*`, `/chat*`, `/llms.txt` and `/.well-known/ai-catalog.json` (D-80, amends D-14).** Nothing else on the host.
- **Every page reads without JavaScript and has a Markdown twin** built from the same page model (D-80). Agents can also find the server through an AI Catalog and an MCP Server Card that lists no Tools (D-81).
- **The look is console style, Darcula dark and IntelliJ Light, with a visitor-chosen accent** (D-88, from the design board Stephen approved). Accessibility is a gate: WCAG 2.2 AA, axe on every page, contrast-tested tokens (D-86).
- **The chat reaches Tools only through Cadence's `PublicChat` entrypoint**, whose Scope set is the Public scope, computed inside Cadence (D-82, answers OQ-01). Overture holds no token, sees no claims, and never calls a Motif.
- **Chat visitors pass Turnstile once per session**, and every limit (per session, per IP hash, message size, history, Tool calls per turn, output tokens, daily cap per model) is checked before the model runs (D-83, D-29).
- **No transcripts** (D-84). **Several Workers AI models are selectable; other providers are shown but disabled** with a pointer to connecting your own agent (D-85, answers OQ-02).
- **Model output is built as text, never HTML** (D-86, D-38).
- **The Grants page is Fermata's** (FER-0005); Overture links to it and lends it the stylesheet (D-87).
- **The chat doesn't host Motif UIs** (D-434 withdrew D-89 and OVT-0008). What a Motif shows on the website is a Panel, drawn by Overture (D-381).
- TypeScript Worker, functional core in an imperative shell (D-24, D-30). No Rust crate; access decisions stay in Counterpoint, inside Cadence.

## Stories

| Id | Title | Context | Tier | Depends on |
| --- | --- | --- | --- | --- |
| OVT-0001 | Overture Worker, the home page and Markdown twins | Site | top | INFRA-0001, INFRA-0003 |
| OVT-0002 | Agent discovery: llms.txt, AI Catalog, MCP Server Card | Site | mid (top plan review) | OVT-0001, CAD-0003 |
| OVT-0003 | Cadence's PublicChat entrypoint, fixed to the Public scope | Gateway | top | CAD-0003, CAD-0004, CTR-0005 (FU-082, FU-084) |
| OVT-0004 | The connection page, with Scopes and Tools read live | Site | top | OVT-0001, OVT-0003 |
| OVT-0005 | Chat service: sessions, limits, cap and the Tool loop | Site | top | OVT-0003 |
| OVT-0006 | Chat page: model picker, streaming, safe rendering | Site | top | OVT-0005 |
| OVT-0007 | Overture on staging and production, with live checks | Site | top | OVT-0006, INFRA-0004, INFRA-0005, OPS-0003, TON-0005 |
| OVT-0008 | Motif UIs in the chat, as an MCP Apps host (withdrawn, D-434) | Site | top | nothing: not built |
| OVT-0010 | Composed pages: the spine, Panels for the Viewer, copies, notes and deadlines | Site | top | CTR-0009, CAD-0011, OVT-0006 |
| OVT-0011 | The home page and /pages/ from Fugue Pages; the site copy leaves the deploy config | Site | top | OVT-0010, FUG-0014, FUG-0011 |
| OVT-0012 | The status page, from cadence.motifs | Site | top | OVT-0010, CAD-0011, CAD-0008 |
| OVT-0014 | The chat's attack and fair-question evals, scored by the worst of several tries (FU-839) | Site | top | OVT-0005, OVT-0006 |
| OVT-0013 | The Owner's own view on the web (D-386 decided) | Site | top | OVT-0012, FER-0013, CAD-0014 |
| OVT-0015 | Your Lessons: the page where the Owner reads and publishes Lessons | Site | top | FER-0013, FER-0019, CAD-0014, REP-0015, OVT-0010 |
| OVT-0016 | Every public page says what it is to search engines and link previews | Site | top | OVT-0010; FUG-0010 for PRs 3 and 4b |
| OVT-0017 | The home page welcomes newcomers, with three ways in (D-455) | Site | top | OVT-0010, FUG-0014 |
| OVT-0018 | Visitors find every page from a plain menu, and see what is new (not planned yet) | Site | top | OVT-0002, OVT-0017, FUG-0010 |

OVT-0001 and OVT-0003 can run in parallel (different Workers). OVT-0004 and OVT-0005 can run in parallel after OVT-0003. Overture's pages can go live before the chat: OVT-0007 may ship the pages first and the chat after, each behind its own production approval.

**Design board:** approved by Stephen on 2026-12-07 (D-88 records the look). Home page copy is still his to approve in OVT-0001's PR.

## Composed views (D-381 to D-386, 2026-12-19)

Stephen: Overture owns all the UI; Motifs stay headless and agent-first; Pages are written in Fugue; pages fail gracefully when one or all Motifs don't answer; a status page; pages render for what the viewer may see, with no broken or empty areas.

- **Overture owns every web view** (D-381). Motifs send data, never markup, and own no route.
- **A page is a spine plus Panels** from a closed list in Counterpoint (D-382, CTR-0009). Panels the viewer can't see, or whose Motif isn't live, are absent: nothing is left behind that says they exist.
- **Pages are Fugue documents** (D-383, FUG-0014): `/` is the Page in Slot `home`, the rest are under `/pages/`. The site copy leaves the deploy config (FU-781, FU-799).
- **A page fails by parts** (D-384): deadlines, last-good copies with an "as of" time, one-line notes linking to `/status`, and a spine (MCP URL, chat, status) that needs no Motif. Lockdown and Disable beat every copy.
- **`/status`** reads `cadence.motifs` with the viewer's access (D-385, OVT-0012).
- **Who a web viewer is** (D-386, decided by Stephen 2026-12-19): public on the web now; the Owner's own view next (OVT-0013).

Order: CTR-0009, then FUG-0014 and CAD-0011 (in parallel), then OVT-0010, then OVT-0011 and OVT-0012 (OVT-0012 also after CAD-0008), then OVT-0013. FUG-0010 builds on OVT-0010. OVT-0011 waits on FUG-0011 (Fugue on staging and production); if the site copy should leave the GitHub variable sooner, a narrower story that only deploys Fugue answering `fugue.page` could replace that dependency.

## The Owner's own pages (2026-12-23)

Pages where the Owner manages something, first Your Lessons (OVT-0015), then the plug-in Motifs' page. They share one line of links, one sign-in (FER-0013) and one way for a page to call a Motif (CAD-0014). They don't wait for OVT-0013, which makes the public pages render for the Owner. Order: FER-0013, then CAD-0014 and REP-0015 with FER-0019 beside them, then OVT-0015.

## New trust boundary

**B11 Internet → Overture**: page requests, chat requests with a Turnstile token and session cookie, and the model's streamed output going back into a browser. Threats: cross-site requests, cost flooding, session theft or replay, oversized input, output that becomes active in the page. OVT-0005 adds B11 to `development/threat-model.md`; B5 (chat model ↔ Tools) gains `PublicChat` in OVT-0003.

## Not in this epic

- The Grants page (FER-0005, D-87) and the sign-in pages (FER-0003).
- What the profile says (Tonic's content source, D-48).
- Anything else on the host, including how its other sections are built.

Written 2026-12-07 (D-143): OVT-0009 privacy notice and terms of use; every story that collects personal data from the public in production waits for it.
