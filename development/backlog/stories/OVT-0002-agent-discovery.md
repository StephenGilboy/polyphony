---
id: OVT-0002
context: Site
epic: OVT
title: Agent discovery - llms.txt, AI Catalog and MCP Server Card
type: edge
wave: null
branch: story/OVT-0002-discovery
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/workers/cadence/src/**
  - edge/workers/cadence/test/**
  - edge/workers/cadence/wrangler.jsonc
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - infra/modules/rate-limit/**
  - infra/roots/production/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/infra/**
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/infra/**
  - development/scripts/tests/live/**
  - development/live/**
  - development/runbooks/deploy.md
  - development/runbooks/restore.md
  - edge/workers/motif-fugue/**
  - edge/packages/fugue/**
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - crates/counterpoint/data/panels.json
  - crates/counterpoint/src/panels.rs
  - crates/counterpoint/src/panels/**
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
  - development/threat-model.md
depends_on: [OVT-0001, CAD-0003]
decisions: [D-06, D-14, D-35, D-42, D-80, D-81, D-365, D-382, D-393, D-395, D-402, D-413]
blocked_by_oq: []
acceptance:
  - "GET /llms.txt lists the MCP URL, what the server is for, and links to the Markdown twin of every page that has one"
  - "GET /llms.txt lists the published Pages the Owner hasn't turned off, under /pages/, and shows no section, the Copy's list or a line exactly as the table in the plan's step 5 says when there are none, more than 50, a stale Copy or a failed read; if the site's live components include Fugue and the list can't be planned, it shows the may be missing line"
  - "fugue.page_list answers slug, title and date of each discoverable Page to a caller with fugue:read, at most 50 and whether there are more, leaves out the Page in Slot home, and answers an empty list and a fixed sentence saying so when there are none or no Page index was ever signed (FU-868)"
  - "Given a refused, lost or unreadable Page index, when fugue.page_list is called, then it answers unavailable, never an empty list"
  - "Given a new Page is published without the discoverable argument, then it is discoverable; and before that, the draft's answer and the preview said that publishing lists it and how to turn that off (D-413)"
  - "the publish answer and fugue.pages each say whether a Page is discoverable; for a Page that is off, the publish answer and the argument's description say that anyone with its address can still read it; and a publish that moves Slot home says so when the Page that loses it joins the list"
  - "Given a Page index signed before this story, then every Page in it reads as discoverable"
  - "Given a Page turned off, when it gets a new version, a Slot moves, another Page is published or unpublished, or it is unpublished and published again without the argument, then it is still off, also in a Fugue that can read the mark but not set it"
  - "GET /.well-known/ai-catalog.json links Polyphony's MCP Server Card, in the format of the AI Catalog and Server Card extension current when the plan is written"
  - "the Server Card names the remote endpoint, supported protocol versions, name, description, repository and website, and lists no Tools, resources or prompts (D-81)"
  - "Given each protocol version the card names, then a client can connect with it, and every version server/discover names is on the card"
  - "the Server Card validates in a test against a copy of the extension's schema pinned by commit"
  - "both documents are built from environment config, so staging's card names staging's URL"
  - "the card, the catalog and /llms.txt carry exactly the headers in the plan's header table, for 200, 304 and the preflight; If-None-Match is compared weakly and may hold a list, * or a weak tag"
security:
  - "Given any request, then the card and catalog carry no Tool, Scope list, user data, internal host or secret"
  - "Given a flood of requests for discovery documents, then the zone's rule counts them per address in production, the card and catalog are static, and /llms.txt reaches Fugue at most as often as a composed page does"
  - "Given a path for the zone's rule that holds a quote, a space, a brace, a backslash, a . or .. segment or //, then the module refuses it"
  - "Given a request with crafted Host or forwarding headers, then no URL in a document comes from a request header"
  - "Given the card on Cadence's path, when an encoded or dot-segment path, a suffix on server-card or another method arrives, then the answer is 404, or 405 for another method, and never the card; only the exact path answers GET, HEAD and the OPTIONS preflight"
  - "Given the card, when a client connects, then access still comes only from tools/list under the client's own Scopes (the card cannot widen anything)"
  - "Given drafts, unpublished Pages, superseded versions or Pages turned off, then fugue.page_list never shows their slug, title or number; and /llms.txt shows a Page that was unpublished or turned off only from a Copy, for at most D-402's bounds, and never while Fugue is Disabled or Lockdown is on or unknown"
  - "Given a Page index whose mark is anything but false, then the whole index is refused"
  - "Given a Page title holding Markdown, a line break or text aimed at an agent, then /llms.txt shows it as one line of link text"
tasks:
  - "PR 1: the card, the repository placeholder and the rate limit's paths (Stephen merges)"
  - "PR 2: the catalog, /llms.txt without Pages, Link headers, production's route rows and the live checks (Stephen merges)"
  - "PR 3: the Page index reads and keeps the mark, for published and unpublished Pages, and nothing sets it"
  - "PR 4: publish sets the mark, the draft, preview and publish answers and fugue.pages say it, and the runbooks for a rollback and a restore (before a restore the Owner notes which Pages are off, and turning them off again is the first step after it); not labelled merge-ready until PR 3 is live on production"
  - "PR 5: fugue.page_list, its source kind, the chat's words and the Tool lists; not labelled merge-ready until PR 4 is live on production, and Stephen sees the titles it would list before its production approval"
  - "PR 6: the Pages section of /llms.txt, after OVT-0011's /pages routes"
---

## Intent
Let agents and registries find and configure Stephen's MCP server on their own, from documents that carry only public metadata and can never say anything about access.

## Notes
SEP-2127 (MCP Server Cards) is Final on the Extensions Track, but the card's and the catalog's formats are pre-release: read both again before PR 1 and PR 2.

Stephen decided on 2026-12-23 that Pages are discoverable by default (D-413). For the builders of PRs 3 to 5:
- **The mark is only ever `false`.** An entry without it is discoverable, so losing it lists a Page. PR 3 keeps it on published and unpublished entries, and `MAX_PAGE_INDEX_BYTES` grows with both.
- **The word is `discoverable`** in the signed index, the arguments and the answers. In Fugue "listed" already means "published", and an agent told to take a Page off the list could unpublish it. PR 4 also rewords `fugue.unpublish_page`'s "Takes a Page off the list", for example "Unpublishes a Page: it can no longer be read".
- **An unpublished Page's mark counts too.** `fugue.pages` doesn't show it, but a Fugue from before PR 3 refuses the index because of it. The rollback runbook says "once any Page has been turned off, unpublished ones included".
- **The "nothing changed" shortcut** in `next_page_index` looks at the version and the Slots only. In PR 4 it looks at the mark too, or turning off a published Page would answer "unchanged" and leave it listed. Test it with the current version and the Slot left alone.
- **Two more cases to test:** the draft's answer for a Page that was turned off and then unpublished, and a publish refused because `discoverable` is the text "false".

## Out of scope
Listing Tools anywhere but `tools/list`. Submitting to registries (a follow-up once production is live).
