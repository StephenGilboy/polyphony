---
id: OVT-0011
context: Site
epic: OVT
title: The home page and /pages/ from Fugue Pages, and the site copy leaves the deploy config
type: edge
wave: null   # after OVT-0010, FUG-0014 and FUG-0011
branch: story/OVT-0011-pages-from-fugue
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/environments.test.ts
  - edge/packages/site-shell/asset-manifest.json
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/bootstrap/**
  - infra/**
  - development/live/overture/**
  - .github/workflows/deploy.yml
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/runbooks/home-page.md
  - development/runbooks/README.md
  - development/runbooks/deploy.md
  - development/runbooks/production-launch.md
  - development/self-hosting.md
  - development/scripts/lib/merge_rules.py
  - development/scripts/repo-settings/**
  - development/scripts/tests/**
  - crates/counterpoint/**
  - crates/counterpoint-wasm/**
  - crates/fugue-core/**
  - edge/packages/counterpoint/**
  - edge/packages/backup/test/declarations.test.ts
  - edge/workers/cadence/test/**
  - edge/workers/motif-fugue/test/**
depends_on: [OVT-0010, FUG-0014, FUG-0011]
decisions: [D-383, D-384, D-382, D-80, D-14, D-104, D-376, D-394, D-395, D-402, D-452]
blocked_by_oq: []
acceptance:
  - "/ renders the Page in Slot home through the composer, and /pages/<slug> renders that Page, each with its Markdown twin"
  - "Given no home Page yet, or Fugue not answering and no copy, when / is asked for, then the spine-only home answers 200 with the MCP URL, the chat, SITE_LINKS and the status link (once /status exists), and with the general line when Fugue failed or is Disabled; until the three keys are gone it is today's home from config instead"
  - "Given /pages/<slug> with no copy and Fugue not answering, then the answer is 503 with Retry-After; given Fugue's not-found, it is 404 exactly as any unknown path"
  - "the home Page's copy is kept in KV, written when its digest changes or its date passes half the stale limit, and deleted only on a clear no from Fugue (its not-found, or opaque), so a cold isolate serves it"
  - "the route table gains /pages* for Overture (llms.txt lists them in OVT-0002)"
  - "the first home Page holds what SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE say today, its counted numbers from site.numbers, and the Owner's Four Principles word for word, written through Fugue's Owner Tools on staging by the Owner's agent; production's first home Page holds OVT-0017's words instead, with the counted numbers and the Four Principles"
  - "Overture reads SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE no more, and a guard fails while anything still does (FU-799, closes FU-781)"
  - "PAGES is on in staging and production in Overture's wrangler config, and only the word on turns composed pages on; their times are constants in Overture's code, held to their rules by a test, and nothing is left for the Owner to set (D-452)"
  - "a staging live scenario asks for / and /index.md and finds a composed page: the spine with the MCP URL and the chat link, and a Panel, as its content under its source line or as its note; staging's home Page always holds one"
  - "Given readSource answering Lockdown on or unknown, a problem, or Fugue Disabled, or not answering in time (D-395), when a Page is composed, then none of the Page's own sections reach the composer, copies included"
  - "counted twice within the first week with PAGES on in staging, and before the three keys go, the PR notes hold how many composed pages showed the general line (D-395), out of all of them and by reason (lockdown_unknown, no_answer, bad_answer, problem), from Overture's log lines, and the count goes to Stephen, who said to revisit D-395 if it shows often, with what the general line means once the keys are gone"
  - "Given a Copy past the fresh time, when a page is asked for, then Fugue is asked first, and the stale Copy shows, marked as of, only when Cadence answered that the read failed or missed its deadline, or while its key rests after that; if Cadence is silent, no Copy shows (D-402)"
  - "Given a Fugue that hangs and a usable Copy, when / is asked for, then the Copy shows with its Panels within the page deadline"
  - "Given a published Page with a Panel kind Fugue doesn't know, when fugue.page reads it, then it answers the Page without that Panel, while drafts and publishing still refuse the kind"
  - "the production pre-flight, before the Owner is asked, refuses to remove the three keys unless / is served from a Page, and passes when the live version no longer reads them or there is none"
security:
  - "Given a home Page with Panels dropped for the Viewer, when / is asked for, then the answer is byte-identical to the same Page written without those Panels, and when nothing is left, byte-identical to the spine-only home"
  - "Given a slug outside Fugue's form (dots, slashes, encoded slashes, look-alike characters), when requested, then it is 404 before any read"
  - "Given a Page whose Panel Blocks a compromised Fugue widened, when Overture plans it, then check_page_blocks and the page read refuse the widened Panel and the rest of the Page renders"
  - "Given a Page that tries to take a Slot or path Overture doesn't know, when published, then Overture ignores it"
  - "Given a Page whose headings or text imitate the spine's sections, when rendered, then ids stay unique and the connect panel, the chat link and the legal links keep their place"
tasks:
  - "home and /pages/ routes on the composer"
  - "KV copy for the home Page and its OpenTofu resource"
  - "migration runbook: the Owner's agent writes the home Page, then the keys are removed"
---

## Intent
The Owner's own words on the site come from Fugue Pages he writes from his agent, and the home page never goes blank when Fugue is away (D-383, D-384).

## Notes
- **From CAD-0011's plan (2026-12-21):** the Page comes from `readSource("fugue.page", ...)` on every request, also when its Copy is fresh, so Lockdown and a Disabled Fugue always win over the Copy (D-384). A Motif bound but not yet probed (up to a minute after a first deploy) gives `not_found`: don't cache that 404.
- **Order in production (changed by the plan, 2026-12-22):** (1) FUG-0014 reaches production through FUG-0011, (2) Overture deploys with `PAGES` on and today's config home as the fallback, (3) the Owner's agent publishes the home Page there, after the Owner approves it, (4) Overture deploys the version that stops reading the three keys, behind the read-only pre-flight.
- **Changed by OVT-0017's plan (2026-12-25):** step 3 is that story's: its two Pages, published on production after its PRs 1 to 3 are released there. The three keys go after that. The note to the Owner before they go also says that whenever the home Page can't show, `/` then offers no plain way to read, only the chat and the MCP URL (D-455).
- Layout A, chosen by Stephen 2026-12-22.

## Out of scope
Posts' reading pages (FUG-0010, which now builds on the composer). Previewing drafts (FU-797).
