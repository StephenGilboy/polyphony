---
id: OVT-0012
context: Site
epic: OVT
title: The status page - every Motif the viewer can see, from cadence.motifs
type: security
wave: null   # after OVT-0010, CAD-0011 and CAD-0008's PR 2 (its PRs 3 and 4, the Owner's switch, aren't needed); not before D-379 (#373) is on main
branch: story/OVT-0012-status-page
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/workers/cadence/src/**
  - edge/workers/cadence/test/**
  - crates/counterpoint/src/panels.rs
  - crates/counterpoint/src/panels/**
  - crates/counterpoint/data/panels.json
  - crates/counterpoint/tests/panels_*.rs
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
  - development/live/overture/**
  - infra/**
depends_on: [OVT-0010, CAD-0011, CAD-0008]
decisions: [D-385, D-384, D-382, D-379, D-61, D-62, D-120, D-121]
blocked_by_oq: []
acceptance:
  - "site.status_summary joins Counterpoint's Panel list, reading cadence.motifs under cadence:read, and status_summary builds its line from motif_status_for's answer for the Viewer and the live components only, with a WASM export and a parity test"
  - "cadence.motifs is readable through Cadence's page read with the public Viewer's Scope set"
  - "/status and /status.md list each Motif the Viewer can see with its state in words and by shape and when it last changed, from cadence.motifs through the page read"
  - "the page says first whether the gateway answered and whether the site is paused by the owner"
  - "Given Cadence not answering, when /status is asked for, then it says the gateway isn't answering and shows no old states as current"
  - "the status is cached for a short time from config, public Viewer only, and never shown stale past it"
  - "the site.status_summary Panel shows one line ('Everything is answering', or which Motifs are not) linking to /status"
  - "the status page is in the page registry and passes the a11y testkit in light and dark at a phone width, with each state in words"
  - "Given a Viewer who can see no live Motif, when /status is asked for, then it shows the gateway and pause lines and 'Nothing here is public yet.', and no list"
  - "the route table gains /status for Overture, and llms.txt lists it"
  - "a staging live scenario reads /status and finds every staging Motif the public Viewer can see"
  - "the STATUS_PAGE flag is gone, and the spine, the notes and the general line (D-395) link to /status"
security:
  - "Given any status answer and live components (property test), when a Motif the Viewer can't see or that isn't live is added in any state, then status_summary's answer is unchanged"
  - "Given the public Viewer, when /status is rendered, then it holds no reason, manifest digest or history"
  - "Given a Motif the Viewer can't see or that isn't live, when /status is rendered, then it is absent, the same whether it is Online, Offline or Disabled"
  - "Given a Motif the Viewer can't see or that isn't live, in any state, when site.status_summary is rendered, then it is byte-identical to the summary without that Motif"
  - "Given a Motif's name or state text holding markup, when rendered, then it is text"
tasks:
  - "status page model, HTML and Markdown renderers"
  - "status summary Panel renderer"
---

## Intent
Anyone can tell from a browser whether the parts of the site they can use are up, with the same access rule as the Tool, so nobody wonders "is it me or is it down" (D-385, D-61).

## Notes
- **From CTR-0009's plan (round 1):** CTR-0009's vocabulary rules refuse `site.status_summary` as D-382 describes it: a `site.*` kind with a Tool or Scope, a Tool whose Motif differs from the kind's prefix, a Scope of the reserved `cadence` (not in `SCOPE_POLICY` until CAD-0008), and liveness from `live`/the registry (which refuse `cadence`). This story amends those rules for a `site` kind that reads a Cadence Tool, with liveness taken from Cadence answering.

## Out of scope
The Owner's reasons and history on the web (OVT-0013), alerts (FU-061), uptime history.
