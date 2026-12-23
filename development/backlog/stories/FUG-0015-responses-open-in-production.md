---
id: FUG-0015
context: Publishing
epic: FUG
title: Readers' Responses open in production
type: infra
wave: null   # after FUG-0006, FUG-0007, FUG-0009, OPS-0008 and FUG-0011
branch: story/FUG-0015-responses-open
model_tier: top
paths:
  - edge/workers/motif-fugue/wrangler.jsonc
  - edge/workers/overture/src/domain/legal/**
  - development/scripts/environments/parity-allowed.json
  - development/live/**
depends_on: [FUG-0006, FUG-0007, FUG-0009, FUG-0011, OPS-0008]
decisions: [D-113, D-114, D-118, D-389]
blocked_by_oq: []
acceptance:
  - "FUGUE_RESPONSES is open in production, and the parity entry for it is gone"
  - "Fugue's legal facts and retention table describe Responses, Reactions, Votes and the Send log, on staging first, before production opens (FU-702)"
  - "Fugue's moderation reserves through OPS-0008's spend ceiling before production opens (FU-758)"
  - "The plan decides whether a fugue:respond Grant made while Responses were closed needs fresh consent"
  - "Given REP-0008's step 1 Grant, when Responses open on production, then it has been revoked first, checked on the Grants page, or was never made"
security:
  - "Given production, when a Response is sent, then it is moderated, readable by the Owner and purged on its retention, as on staging (FU-785)"
tasks:
  - flip the switch, facts, live checks
---

## Intent
Open readers' Responses on production once everything that handles them is live, so nothing a stranger writes is kept with no way to moderate, read or clear it.
