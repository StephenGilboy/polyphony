---
id: REP-0008
context: Library
epic: REP
title: Spike - how an agent session holds the Owner's Agent Grant
type: spike
wave: null   # after FER-0007
branch: story/REP-0008-agent-grant-spike
model_tier: top
paths:
  - development/spikes/agent-grant/**
  - development/runbooks/agent-grant.md
  - development/runbooks/README.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
  - development/threat-model.md
  - development/backlog/stories/**
  - development/backlog/epics/FER.md
  - development/backlog/followups/**
  - development/backlog/readiness.md
depends_on: [FER-0007, OPS-0005]
decisions: [D-34, D-285, D-345, D-357, D-358, D-420, D-461, D-462, D-464]
blocked_by_oq: []
acceptance:
  - "A short report in development/spikes/agent-grant says how a cloud agent session and a local agent session each connect to Polyphony with a Grant that holds only the agents' set (D-345, D-461), released once with the Owner's TOTP code: the cloud session through a claude.ai connector, tried on production with the exact Agent Grant (PR 2); the local one tried on staging"
  - "It names where the token sits, how it refreshes without a person, how the Owner revokes it, and what an injected model in that session could do with it"
  - "A runbook development/runbooks/agent-grant.md with the Owner's steps, fewest manual ones first"
  - "If no safe way exists without a new Subject kind, the report says so and FU-713 becomes a story"
  - "If granting exactly the agents' set needs a change in Fermata, the report names it and the story is written"
  - "Given Stephen hasn't said yes in his own words to step 1 (cloud reading on the wider Grant), then no connector is made before the exact Agent Grant is on production"
  - "The report says how the Owner reviews what the Agent Grant did (FU-842): what record of each Tool call exists or must be added (Tool, time, outcome and that it came through an Agent Grant, never argument text), how long it is kept, that no agent credential can change it, and how a random sample and calls outside its tasks reach the Owner"
  - "The runbook's hijack steps revoke every live Grant of the client, then cover its Proposals and Sketches by time window, and say what waits for FU-842's record"
  - "The hijack steps give the exact read-only command for a Grant's entries in Fermata's Audit log, which the leaked Grant page links; say that a call Cadence refused leaves no line with a Grant id; and have the Owner import his Lessons again after the clean-up if a load ran in the window"
security:
  - "Given the token wherever an agent session's Grant is held or used, when a prompt-injected model or hostile dependency reads it, then the report shows it can reach only the agents' set, and the accepted-risk text for the threat model is drafted (as D-285's) and says that, once the set holds fugue:write (D-464), whoever has the token can read and change drafts and publish on the blog, by answering Fugue's question itself (D-462); met by PR 2, once FER-0017 is on production, and PR 1 doesn't claim it"
  - "Given a curation sitting has ended, when the Grants page is read, then no live Grant holds repertoire:curate; the curation folder is a guard against mistakes, and the report doesn't count it as a control"
  - "Given the claude.ai connector, when its Grant is read after any sign-in, then it never holds repertoire:curate"
tasks:
  - try the local session on staging with Repertoire's Scopes and the cloud session on production, as the plan's test plan says, then write up
---

## Intent
Find the least manual, least risky way for the Owner's agents, in the cloud and on the Owner's machine, to hold a Grant that can read, keep Sketches and propose, but never publish a Lesson.

## Notes
- The agents' set is `repertoire:read`, `repertoire:shelf` and `repertoire:propose`, and from FER-0025 also the Public reads `tonic:read` and `fugue:read` (D-461). From FER-0026's last PR it also holds `fugue:read_private` and `fugue:write`, and only claude.ai gets it without asking (D-464). The report describes the set as it is on the day of the trial.

## Out of scope
Building anything in Fermata; if the spike shows Fermata must change, that is a new story.
