---
id: MUI-0001
context: Motif
epic: MUI
title: The view bridge and Echo's view, the template for every Motif view
status: parked
type: edge
wave: null   # parked (D-434); after CAD-0009 and MOT-0001
branch: story/MUI-0001-view-bridge
model_tier: top
paths:
  - edge/packages/view-bridge/**
  - edge/workers/motif-echo/**
  - development/templates/motif/**
  - edge/package.json
  - edge/pnpm-lock.yaml
  - edge/pnpm-workspace.yaml
depends_on: [CAD-0009, MOT-0001, ACC-0001]
decisions: [D-62, D-63, D-04, D-25, D-30, D-32, D-35, D-38, D-42, D-120, D-121, D-124]
blocked_by_oq: []
acceptance:
  - "the view bridge lets a view receive tool results, call its own Motif's Tools, open an allowlisted link and ask for a display mode, and offers nothing else"
  - "Echo's echo.say names a view that shows the echoed text, and still returns the same text as content"
  - "Echo's resource RPC returns its view only with valid claims whose Scopes allow a Tool naming it"
  - "the built view is one self-contained HTML document with every script and style inlined and a CSP meta tag that allows them by hash, with default-src none and connect-src none, and its SHA-256 written into Echo's manifest at build"
  - "Given a test host that renders the view in a sandboxed iframe, when a tool result arrives, then the view shows it, and axe finds no WCAG 2.2 AA violation in light and dark host themes and at a phone width"
  - "the Motif template gains the view, the bridge and a README section on adding one"
  - "the view uses no UI framework"
  - "Echo's view is checked by the a11y testkit inside the test host: keyboard walk (no skip link: it is a view), lang, reflow, targets, reduced motion and forced colours as well as axe, so every Motif's view starts from a template that passes; the Motif template carries that testkit wiring"
security:
  - "Given a tool result holding HTML, script tags or a javascript: URL, when the view shows it, then it appears as text and nothing runs"
  - "Given a built view, when it is checked, then it holds no outside URL in a src, href, import or url(), and no ui/message or ui/update-model-context call"
  - "Given a view that asks to open a link to a host not on the allowlist, when the bridge receives it, then nothing is opened"
  - "Given a message posted to the view from anything but its host, when it arrives, then the bridge ignores it"
  - "Given a call for the view's resource without claims, with claims for another Motif, or with claims lacking a Scope that sees it, when Echo receives it, then it is refused and nothing is returned"
  - "Given a built view or the Echo deploy, when it is inspected, then the test host and testkit are absent"
  - "Given the view bridge's dependencies, when they are added, then each is pinned exactly and checked for advisories, and none fetches anything at runtime"
tasks:
  - "edge/packages/view-bridge: a narrow wrapper over the MCP Apps App API, or our own postMessage client if the plan finds that smaller and safer"
  - "a build step that inlines a view and writes its CSP hashes"
  - "Echo's view and resource RPC"
  - "a test host with the MCP Apps host bridge, run in the Workers pool or Playwright, with axe"
  - "template and README"
---

## Intent
**Parked (2026-12-23, D-434):** don't build or plan this yet. Views in chat apps wait until a Motif in this repository has a good reason for one; D-434 says what counts and what comes back first.

Give every Motif one safe, tested way to show a view, proven on Echo, so Tonic, Arpeggio and private Motifs start from a template that is already locked down (D-62, D-63).

## Notes
- Research (D-42): the MCP Apps spec's View protocol and its SDK (`@modelcontextprotocol/ext-apps`): current version, size, advisories, and whether its App class can be used without its framework examples. Hosts' default CSP and theme variables.
- CLAUDE-style rules for pages apply to views too: look at what you built, at a phone width and in dark mode.

## Out of scope
Real Motifs' views (their own epics). Overture as a host (Overture epic).
