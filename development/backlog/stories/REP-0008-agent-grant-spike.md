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
depends_on: [FER-0007]
decisions: [D-34, D-285, D-345]
blocked_by_oq: []
acceptance:
  - "A short report in development/spikes/agent-grant says how a cloud agent session and a local agent session each connect to Polyphony with a Grant that holds only repertoire:read, repertoire:shelf and repertoire:propose, released once with the Owner's TOTP code"
  - "It names where the token sits, how it refreshes without a person, how the Owner revokes it, and what an injected model in that session could do with it"
  - "It says how the Owner reviews what the Agent Grant did (FU-842): what record of each Tool call exists or must be added (Tool, time, outcome and that it came through an Agent Grant, never argument text), how long it is kept, that no agent credential can change it, and how a random sample and calls outside its tasks reach the Owner"
  - "A runbook development/runbooks/agent-grant.md with the Owner's steps, fewest manual ones first"
  - "If no safe way exists without a new Subject kind, the report says so and FU-713 becomes a story"
security:
  - "Given the token in an agent session's environment, when a prompt-injected model or hostile dependency reads it, then the report shows it can reach only Repertoire's agent Scopes, and the accepted-risk text for the threat model is drafted (as D-285's)"
tasks:
  - try both against staging's Echo with an Owner Grant narrowed to Echo's Scopes, then write up
---

## Intent
Find the least manual, least risky way for the Owner's agents, in the cloud and on the Owner's machine, to hold a Grant that can read, keep Sketches and propose, but never publish.

## Out of scope
Building anything in Fermata; if the spike shows Fermata must change, that is a new story.
