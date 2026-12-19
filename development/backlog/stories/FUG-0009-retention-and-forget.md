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
  - "Given expired duplicate hashes and drop counts past their window, when the purge runs, then they are deleted, and a Dropped row's duplicate_key is emptied with its hash"
  - "Given Send log rows older than the longest limit window (cut-off from fugue-core), when the purge runs, then they are deleted (FUG-0005 drift 9)"
  - "Given a Dropped text-free row, when the purge runs, then it is kept until the listing window has passed, decided by the same fugue-core function fugue.my_responses uses, then deleted (D-377)"
  - "Given a valid forget request signed by Fermata for a Subject, when received, then every Response, Reaction and Vote of that Subject is deleted, featured ones are unfeatured first, and the derived counts drop by theirs; the order is their duplicate_keys rows (through responses.duplicate_key, since the keys are MACs), then their Responses (Dropped text-free rows included), Reactions, Votes and Send log rows"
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
