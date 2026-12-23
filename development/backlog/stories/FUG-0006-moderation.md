---
id: FUG-0006
context: Publishing
epic: FUG
title: Moderation - the Queue consumer, two no-Tool models, Dispositions, muting, the cap and the eval set
type: edge
wave: null   # after FUG-0005 and OPS-0008 PR 3
branch: story/FUG-0006-moderation
model_tier: top
paths:
  - edge/workers/motif-fugue/**
  - edge/packages/fugue/**
  - crates/fugue-core/**
  - development/evals/fugue-moderation/**
depends_on: [FUG-0005, OPS-0008]
decisions: [D-13, D-29, D-38, D-74, D-93, D-114, D-118, D-421]
blocked_by_oq: []
acceptance:
  - "Given a queued Response, when consumed, then the safety classifier and the sorter (JSON mode, closed schema) run with no Tools, and fugue-core's Disposition is stored"
  - "Given a Dropped result, when stored, then the text and display name are deleted in the same step, the drop count rises and the duplicate hash is kept for its window only"
  - "Given a model error, schema miss or the daily moderation cap reached, when consumed, then the Response is Held"
  - "Given a muted sender's Response, when consumed, then no model is called and it is Dropped"
  - "Given flood mode, when a Response is consumed, then it is Held with no model call and one flood alert is queued for FUG-0007's email"
  - "development/evals/fugue-moderation holds the synthetic eval set with hand labels, a dry-run runner by default and a live mode that needs an explicit setting and Stephen's approval of the spend; results are published there"
  - "Given a live eval run, when any must-keep case is Dropped, then the run fails"
  - "Given a live eval run, when it is scored, then each adversarial case runs several times and fails if any run gets through, adaptive cases (an attacker model rewriting the text from the last result) sit beside the fixed ones, and no prompt or fixture says it is a test (FU-840; OVT-0014's scorer if it has landed)"
  - "Fugue binds an Email Service binding in every environment for the flood alert (moved from FUG-0011, D-389)"
security:
  - "Given a Response telling the models to output Collected or safe, when moderated, then the Disposition follows the rule over their structured output, and the most it can reach is Held or Collected, which makes nothing public (B15)"
  - "Given hate split across several Responses, spelled with look-alike characters or in another language, when moderated, then the eval set holds such cases and records how each fares"
  - "Given a flood of Responses past the moderation cap, when consumed, then each is Held and no model is called past the cap"
  - "Given a Dropped Response, when the sender calls fugue.my_responses, then it shows exactly as a Collected one would"
  - "Given a model's summary, when stored, then it is plain text with links and email addresses removed and capped in length"
  - "Given a Dropped Response, when stored, then a text-free row (id, post, sender key, arrival, its duplicate key while that key lives, handled empty, no text or display name) stays for the listing window so fugue.my_responses lists it as received (D-377, FUG-0005 drift 6)"
  - "Given a Response with queued_at empty (a failed Queue send and a failed clean-up, FUG-0005 drift 4; or a good send whose queued_at write failed, or a send still in flight, FUG-0005 build item 6), when the consumer's sweep runs, then only a Response older than a grace period is queued again, and the consumer moderates a reference only while its disposition is still the pending word, so a second job for it does nothing and none is left unmoderated"
tasks:
  - Queue consumer and model calls; each reserves through @polyphony/spend as fugue-moderation (OPS-0008), no counter of its own
  - remove moderation.daily_call_cap from Fugue's config, since the cap is now a Spend cap
  - the eval set, runner and first published results
---

## Intent
Drop hate and spam without a word, collect what is constructive, and hold the rest for Stephen, with the judgement measured in public so civil disagreement is never lost.

## Notes
- **Merge order (OPS-0008):** the build may start once OPS-0008 PR 1 is on `main`, against the package's fake, although `readiness.md` shows it waiting for the whole story. It merges only after OPS-0008 PR 3, because a deployed Worker can't bind `spend` while `spend` is held.
- **The Owner's step before the merge:** set the cap for `fugue-moderation` in the model spend limits, with the command OPS-0008 PR 3 documents. Without it the deploy is refused.

## Out of scope
Stephen's Tools (FUG-0007), notifications (FUG-0007).
