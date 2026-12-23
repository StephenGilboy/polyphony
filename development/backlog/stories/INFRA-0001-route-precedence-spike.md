---
id: INFRA-0001
context: Platform
epic: INFRA
title: Spike - can Polyphony's Workers own their paths on stephengilboy.com?
status: done
type: spike
wave: 0
branch: story/INFRA-0001-routes
model_tier: top
human_gate: true
paths:
  - infra/spikes/route-precedence/**
  - requirements/decisions.md
  - requirements/open-questions.md
  - development/backlog/plans/INFRA-0001.md
  - .github/workflows/route-spike.yml
  - .github/dependabot.yml
  - development/backlog/pr-notes/INFRA-0001-ci-run.md
  - development/backlog/readiness.md
  - development/backlog/pr-notes/INFRA-0001.md
  - development/backlog/stories/INFRA-0001-route-precedence-spike.md
depends_on: [PLAT-0002, PLAT-0003, PLAT-0005]
decisions: [D-14, D-06, D-20, D-47, D-15]
blocked_by_oq: [OQ-08]
acceptance:
  - "a written finding, with Cloudflare doc links, on whether a Worker route for a path beats a Custom Domain on the same host, and which wins between overlapping routes"
  - "a throwaway set of four hello Workers (cadence, fermata, overture, and a catch-all standing in for the rest of the host) with routes, deployed on a throwaway subdomain by default, in both a Custom Domain and a catch-all route layout, and a script that curls each path and prints which Worker answered"
  - "a recommended routing table for D-14, naming the exact .well-known paths and which Worker owns each, or the fallback to mcp.stephengilboy.com, recorded as a proposed decision"
tasks:
  - read Cloudflare docs on routes vs custom domains and route matching
  - write the hello Workers and the route-precedence check; run.sh deploys, checks and tears down every layout and route set on the spike host from the temporary route-spike workflow, after Stephen approves its environment (human gate, D-47); Stephen runs bootstrap.sh once for the credential
  - a follow-up PR writes FINDING.md's Observed sections, D-44 [PROPOSED] and the OQ-08 close-out from the run's report, removes route-spike.yml, and gets the code re-review; the story stays open until then
  - write the finding
---

## Intent
Settle OQ-08 before Fermata and Overture pick their URLs, since the canonical MCP URL is the token audience and is painful to change later.
