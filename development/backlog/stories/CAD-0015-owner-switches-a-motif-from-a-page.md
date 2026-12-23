---
id: CAD-0015
context: Gateway
epic: CAD
title: The Owner switches a Motif from a page, with a fresh code
type: security
wave: null   # after CAD-0008, FER-0013 and CAD-0014 (both planned in #509)
branch: story/CAD-0015-owner-switch-page
model_tier: top
paths:
  - crates/counterpoint/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/cadence/**
  - edge/workers/fermata/**
  - edge/workers/overture/**
  - development/live/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/runbooks/motif-switch.md
  - GLOSSARY.md
depends_on: [CAD-0008, FER-0012]
decisions: [D-433, D-61, D-34, D-37, D-60, D-160, D-24, D-30, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given the Owner signed in on the site, when they open the Motifs page, then it lists every Motif in the registry with its state, reason and last change"
  - "Given no Motif has reported yet, when the Owner opens the page, then it says 'No Motif has reported yet. Each one appears after its first probe.'"
  - "Given the Owner picks Disable or Enable for one Motif, when the confirm page opens, then it names that Motif, that action and the environment, and asks for an Owner code"
  - "Given a valid code, when it is posted, then the registry changes through the same path as CAD-0008's command, the history says it came from the page, and the page shows the state read back"
  - "the page works on a phone"
security:
  - "Given an Owner session and no fresh code, when Disable or Enable is sent, then it is refused and nothing changes"
  - "Given a code confirmed for one Motif and action, when another Motif or the other action is sent with it, then it is refused"
  - "Given a Visitor, or nobody signed in, when the page or its action is asked for, then the answer names no Motif"
  - "Given a cross-site request, when it reaches the action, then it is refused and no code is counted"
  - "Given any token or Tool, when a model tries to Disable or Enable a Motif, then it can't: the page is reached only with the browser session and a code"
  - "Given Lockdown is on, when the Owner switches a Motif from the page, then it is refused, and the command still works"
  - "Given the registry can't be written, when the code is accepted, then the page says it failed or isn't known, never that it is done"
tasks:
  - "a kind of confirmation for the switch, naming the Motif and the action"
  - "Cadence's Owner page call for status and the switch"
  - "the page, and its line in motif-switch.md"
---

## Intent
The Owner can switch one Motif off or on from a phone, where there is no terminal, without a chat client's model ever being able to do it.

## Notes
- From CAD-0008's plan review (round 1, option C) and FU-065. CAD-0008 ships the command first.
- FER-0013 brings the Owner's browser session and a fresh code that confirms exactly what was shown; CAD-0014 brings Cadence's closed list of calls the Owner's pages may make. Both are only planned (#509): add them to `depends_on` once their stories are on `main`, and don't plan this story before then.
- The plan settles where the page lives, how the registry records that a change came from a page (`via` has only Tool and CommandLine today), and whether Disable needs the code as Enable does.

## Out of scope
Any Tool that switches a Motif. An Owner alert when a Motif goes Offline (FU-061).
