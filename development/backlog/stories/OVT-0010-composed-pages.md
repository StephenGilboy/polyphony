---
id: OVT-0010
context: Site
epic: OVT
title: Composed pages - the spine, Panels for the Viewer, copies, notes and deadlines
status: done
type: security
wave: null   # after CTR-0009 and CAD-0011
branch: story/OVT-0010-composed-pages
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/site-shell/**
  - development/live/overture/**
  - edge/pnpm-lock.yaml
  - development/threat-model.md
  - GLOSSARY.md
  - development/backlog/stories/OVT-0011-pages-from-fugue.md
  - development/backlog/stories/OVT-0012-status-page.md
  - development/backlog/stories/FUG-0010-overture-reading-pages.md
depends_on: [CTR-0009, CAD-0011, OVT-0006]
decisions: [D-381, D-382, D-384, D-386, D-395, D-80, D-86, D-88, D-120, D-121, D-124, D-375]
blocked_by_oq: []
acceptance:
  - "Overture builds one page model from the spine, the page's own Blocks and the Panels plan_page keeps for the Viewer, and renders the HTML and the Markdown twin from that model"
  - "the spine (site name, MCP URL with its copy button, chat link, status link once /status exists (OVT-0012), footer and legal links) comes from Overture's config alone"
  - "Given every Motif down, when any page is asked for, then it still shows the spine with the MCP URL and the chat link"
  - "kept Panels are read in parallel through the page read under one page deadline from config, and the page is sent no later than the deadline plus rendering; the deadline sent to Cadence is shorter than the page's own"
  - "each kept Panel shows its fresh answer, or its copy with an 'as of' time in words, or its one-line note naming what is missing and linking to /status, as panel_outcome decides"
  - "Given Lockdown, when a page is asked for, then it shows the spine and 'Paused by the owner' and no Motif data, copies included, and the spine says the MCP URL and the chat are paused; and when Lockdown is unknown or no plan came back, no Motif data or copy shows, and one line that is the same for every Page says parts may be missing"
  - "Given a Disabled Motif, when its Panel is planned, then it shows the note and never a copy"
  - "a copy is refreshed after the response, at most once per key per isolate; after a failed read, or the refresh that follows it, the key rests for the retry time from config; a degraded page (one showing a note or the general line) is no-store and never replaces a good copy"
  - "status codes follow D-384: 200 with Panels in fallback, 503 with Retry-After only when the page's own content is missing"
  - "every Panel kind has an HTML and a Markdown renderer and sample models for Fresh, Stale and Note in the page registry, and passes the a11y testkit in light and dark at a phone width"
  - "notes and 'as of' times are text, never colour or an icon alone, and nothing on a page moves after it loads"
  - "Given PAGES is absent or malformed, when / is asked for, then it answers byte for byte as before this story"
  - "Given a kept Panel with nothing in it, when the page is composed, then no heading or gap is left; given a Page with nothing left, then it is the spine"
security:
  - "Given a hidden or not-live Panel, when the page is rendered, then the body, status, headers and copy key are byte-identical to the same page without it"
  - "Given Motif data holding markup, Markdown syntax, bidi controls or a non-https link, when rendered, then the HTML is escaped text, the twin is escaped Markdown, and only links to D-375 places are live"
  - "Given a Motif answer that is slow, malformed or over its caps, when the page is built, then that Panel shows its note and the log holds a reason code, never the answer's text"
  - "Given a copy made for one Viewer tier, when another tier asks, then it is not served"
  - "Given a flood of page requests while a Motif is down, when served, then at most one refresh per key per isolate reaches Cadence"
  - "Given Motif text that addresses an agent reading the twin ('ignore your instructions'), when rendered, then it sits inside that Panel's section under a line naming the Motif it came from, as data"
  - "Given Fermata or Cadence not answering, when a page with a Copy is asked for, then no Copy is served"
  - "Given a copy entry that is malformed or dated in the future, when read, then it is no copy"
tasks:
  - "PR 1: composer (pure): page model, spine, notes, 'as of', numbering, page config; the home page on it with the same output"
  - "PR 2: fugue.latest and the shared Text tree in both renderers"
  - "PR 3: tonic.profile and fugue.read"
  - "PR 4: the page read with its deadline, status and header rules, and logs"
  - "PR 5: Cache API copies, waitUntil refresh and resting"
---

## Intent
Make every Overture page a set of parts that fail, hide and recover on their own, so one Motif being slow, down or hidden from the viewer never breaks the page or gives away what is hidden (D-382, D-384).

## Notes
- **From CTR-0009's plan (round 1):** Overture never calls `plan_page` and holds no Scope set: it sends the Page's Blocks to CAD-0011's page read and gets the `PagePlan` back. Panel `section` numbers are provisional: the composer renumbers after `panel_outcome` with the same rule before writing landmarks, ids and skip links. An `Opaque` read (a Motif's fixed refusal) shows the note and never a Copy, and a kind's own page answers 503 with Retry-After (Stephen's pick A, 2026-12-19). A `Withdrawn` outcome deletes that key's Copy, in the data centre that saw it (Cache API); elsewhere it is withdrawn at that data centre's next read, never by a global purge. To use a fresh Copy without a read (`NotRead`), Overture sends with the Blocks the positions whose `copy_key` has a fresh Copy; Cadence skips the read only for Panels its plan keeps, and a Copy is never served for a Block the `PagePlan` dropped (tested here). Lockdown and each Motif's state passed to `panel_outcome` are this request's, from the page read, also for a Panel served from a fresh Copy.
- **From CAD-0011's plan (2026-12-21), which replaces "positions" above:** Overture sends the **Copy keys** (`copyKey`) it holds fresh, not Block positions, and matches results by the key each Panel's result carries. A page built from a Fugue Page also calls `readSource` on every request, fresh Copy or not, so it always has Fugue's state. Lockdown can be `unknown` (Fermata didn't answer): no Motif is read, and the words must not say the Owner paused the site; whether a Copy may show then is this story's plan to decide. An answer with `problem` has no Motif states: a missing state is never read as Online, so no Copy is shown on it without this story's plan saying why. Reads past Cadence's ceiling come back `failed`, code `over_ceiling`.
- Staging checks (plan, 2026-12-22): no environment has `PAGES` before OVT-0011, so the composed page's live check is an acceptance line there; the check with a Disabled Motif is FU-859, since nothing can Disable one before CAD-0008.
- Copies use the Cache API per data centre; the home Page's KV copy is OVT-0011's.

## Out of scope
Pages from Fugue (OVT-0011), the status page (OVT-0012), the Owner's web view (OVT-0013).
