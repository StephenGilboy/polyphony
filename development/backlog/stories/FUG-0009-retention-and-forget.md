---
id: FUG-0009
context: Publishing
epic: FUG
title: Retention, the daily purge and Fugue's side of Forget me
type: edge
wave: null   # after FUG-0007
branch: story/FUG-0009-retention
model_tier: top
paths:
  - edge/workers/motif-fugue/**
depends_on: [FUG-0007]
decisions: [D-39, D-99, D-118]
blocked_by_oq: []
acceptance:
  - "Given Responses past their configured period for their state, when the daily purge runs, then they are deleted and featured ones are kept while featured"
  - "Given expired duplicate hashes and drop counts past their window, when the purge runs, then they are deleted"
  - "Given a valid forget request signed by Fermata for a Subject, when received, then every Response, Reaction and Vote of that Subject is deleted, featured ones are unfeatured first, and the derived counts drop by theirs"
security:
  - "Given a forget request that is unsigned, expired, replayed or signed by any key but Fermata's, when received, then it is refused and nothing is deleted"
  - "Given a forgotten Subject, when any table is searched, then no row holds their SubjectId"
  - "Given the purge failing halfway, when it runs again, then it finishes without error and deletes nothing it shouldn't"
tasks:
  - the purge cron
  - the forget RPC (FU-093, FU-177)
---

## Intent
Keep readers' words only as long as they are useful, and let anyone who asks be forgotten here too.

## Out of scope
Fermata's side of Forget me.
