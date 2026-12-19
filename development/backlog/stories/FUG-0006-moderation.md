---
id: FUG-0006
context: Publishing
epic: FUG
title: Moderation - the Queue consumer, two no-Tool models, Dispositions, muting, the cap and the eval set
type: edge
wave: null   # after FUG-0005
branch: story/FUG-0006-moderation
model_tier: top
paths:
  - edge/workers/motif-fugue/**
  - development/evals/fugue-moderation/**
depends_on: [FUG-0005]
decisions: [D-13, D-29, D-38, D-74, D-93, D-114, D-118]
blocked_by_oq: []
acceptance:
  - "Given a queued Response, when consumed, then the safety classifier and the sorter (JSON mode, closed schema) run with no Tools, and fugue-core's Disposition is stored"
  - "Given a Dropped result, when stored, then the text and display name are deleted in the same step, the drop count rises and the duplicate hash is kept for its window only"
  - "Given a model error, schema miss or the daily moderation cap reached, when consumed, then the Response is Held"
  - "Given a muted sender's Response, when consumed, then no model is called and it is Dropped"
  - "Given flood mode, when a Response is consumed, then it is Held with no model call and one flood alert is queued for FUG-0007's email"
  - "development/evals/fugue-moderation holds the synthetic eval set with hand labels, a dry-run runner by default and a live mode that needs an explicit setting and Stephen's approval of the spend; results are published there"
  - "Given a live eval run, when any must-keep case is Dropped, then the run fails"
security:
  - "Given a Response telling the models to output Collected or safe, when moderated, then the Disposition follows the rule over their structured output, and the most it can reach is Held or Collected, which makes nothing public (B15)"
  - "Given hate split across several Responses, spelled with look-alike characters or in another language, when moderated, then the eval set holds such cases and records how each fares"
  - "Given a flood of Responses past the moderation cap, when consumed, then each is Held and no model is called past the cap"
  - "Given a Dropped Response, when the sender calls fugue.my_responses, then it shows exactly as a Collected one would"
  - "Given a model's summary, when stored, then it is plain text with links and email addresses removed and capped in length"
  - "Given a Dropped Response, when stored, then a text-free row (id, post, sender key, arrival, its duplicate key while that key lives, handled empty, no text or display name) stays for the listing window so fugue.my_responses lists it as received (D-377, FUG-0005 drift 6)"
  - "Given a Response left with queued_at empty after a failed Queue send and a failed clean-up (FUG-0005 drift 4), when the consumer's sweep runs, then it is queued or dropped, never left unmoderated"
tasks:
  - Queue consumer, model calls, cap counter (D-29's pattern)
  - the eval set, runner and first published results
---

## Intent
Drop hate and spam without a word, collect what is constructive, and hold the rest for Stephen, with the judgement measured in public so civil disagreement is never lost.

## Out of scope
Stephen's Tools (FUG-0007), notifications (FUG-0007).
