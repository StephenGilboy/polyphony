---
id: INFRA-0001
context: Platform
epic: INFRA
title: Spike - can Polyphony's Workers own their paths on stephengilboy.com?
type: spike
wave: 0
branch: story/INFRA-0001-routes
model_tier: top
human_gate: true
paths:
  - infra/spikes/route-precedence/**
depends_on: []
decisions: [D-14, D-06, D-20]
blocked_by_oq: [OQ-08]
acceptance:
  - "a written finding, with Cloudflare doc links, on whether a Worker route for a path beats a Custom Domain on the same host, and which wins between overlapping routes"
  - "a throwaway set of four hello Workers (cadence, fermata, overture, and a catch-all standing in for the rest of the host) with routes, and a script that curls each path and prints which Worker answered"
  - "a recommended routing table for D-14, or the fallback to mcp.stephengilboy.com, recorded as a proposed decision"
tasks:
  - read Cloudflare docs on routes vs custom domains and route matching
  - write the hello Workers and the check script; Stephen deploys them to stephengilboy.com and runs the script (human gate), then deletes them
  - write the finding
---

## Intent
Settle OQ-08 before Fermata and Overture pick their URLs, since the canonical MCP URL is the token audience and is painful to change later.
