---
id: MUI-0002
context: Gateway
epic: MUI
title: The Motif status view
status: parked
type: edge
wave: null   # parked (D-434); after MUI-0001 and CAD-0008
branch: story/MUI-0002-status-view
model_tier: top
paths:
  - edge/workers/cadence/src/views/**
  - edge/workers/cadence/src/domain/own_tools/**
  - edge/workers/cadence/src/shell/own_tools/**
  - edge/workers/cadence/test/views/**
depends_on: [MUI-0001, CAD-0008]
decisions: [D-64, D-61, D-62, D-63, D-30, D-32, D-35, D-38, D-120, D-121, D-124]
blocked_by_oq: []
acceptance:
  - "cadence.motifs names a view, ui://cadence/motifs, that shows each Motif the caller can see with its state and when it last changed"
  - "Given the Owner's Grant, when the view shows, then it also shows reasons and recent transitions, for each Motif the command that switches it off or on, as static text from the public runbook (D-433: there is no Disable Tool; if one exists by then, this story's plan may add its button)"
  - "the view refreshes by calling cadence.motifs again, never by reaching anything else"
  - "the state is shown by text and shape as well as colour, and axe finds no WCAG 2.2 AA violation in light and dark host themes and at a phone width"
  - "the status view passes the a11y testkit, and a state change is announced through a polite status in words (Online, Degraded, Offline, Disabled)"
security:
  - "Given a Visitor's view, when it is rendered, then the page shows no Disable control, and a Disable call sent from it anyway is refused: as an unknown Tool while none exists, by Scope if one does (the view's HTML is the same for everyone, so Cadence's check is the guard)"
  - "Given a Motif's reason text, when it is shown, then it is rendered as text"
  - "Given the view is read by a Grant that can see no Motif, when it shows, then it says so and reveals no Motif name"
tasks:
  - "view source and build with the bridge from MUI-0001"
  - "Cadence serves its own view through the same path as a Motif's"
  - "test host scenarios for a Visitor and the Owner"
---

## Intent
**Parked (2026-12-23, D-434):** don't build or plan this yet. Views in chat apps wait until a Motif in this repository has a good reason for one; D-434 says what counts and what comes back first. Until then `cadence.motifs` answers in text (CAD-0008), and the status page (OVT-0012) shows the same on the web.

One place, inside the chat client, where a Visitor sees which public Motifs are up and the Owner sees and switches every Motif, proving the registry and the views together (D-64).

## Out of scope
Any web page for Motif health (agents first, D-62). Amended 2026-12-19 by D-385: Overture's `/status` page (OVT-0012) reads the same `cadence.motifs`; this view stays the in-agent one.
