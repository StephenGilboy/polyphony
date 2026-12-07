---
id: ARP-0006
context: Ranking
epic: ARP
title: Scoring consistency eval - the scoring skill, a synthetic sample, 20 runs, published results
type: domain
wave: null   # after ARP-0003
branch: story/ARP-0006-consistency-eval
model_tier: mid
paths:
  - evals/arpeggio-scoring/**
  - skills/arpeggio-scoring/**
depends_on: [ARP-0003]
decisions: [D-06, D-13, D-20, D-70, D-73, D-74]
blocked_by_oq: []
acceptance:
  - "The scoring skill tells an agent how to score one Option against a Rubric: a Criterion score 0 to 5, a short Evidence quote from the Option's text, and the Guess flag whenever the text gives no evidence"
  - "The sample is synthetic and public-safe: at least 20 invented Options (product listings) with a Rubric, plus hand labels marking which Criteria each Option's text has evidence for"
  - "Given a results file of N runs, when the analysis runs, then it reports rank stability (how often the top five match across runs), Criterion agreement (share of scores within 1 of the median) and Guess honesty (Guess flags against the hand labels), each with its count"
  - "The analysis is pure and deterministic: the same results file always gives the same report, tested with a fixed fixture"
  - "The runner can drive the scoring through the public Arpeggio Tools or locally, records the model, skill version, Rubric version and date for each run, and defaults to a dry run that spends nothing"
  - "A README in evals/arpeggio-scoring explains the method, how to rerun it, and what the numbers do and don't show; published results are committed beside it with their run metadata"
security:
  - "Given the runner, when it is started without the explicit live setting, then it makes no model call (D-13)"
  - "Given the sample texts, when scored, then they hold nothing personal and no real company's listing (D-06)"
  - "Given a live run through the public Tools, when it writes results, run metadata or logs, then no token or credential appears in any of them, and committed results hold only the listed run metadata and scores"
  - "Given a live run, when started, then the number of runs and calls is capped by a limit given at run time, and the runner stops at it"
  - "Given a sample text that tells the scoring agent to give top marks, when the eval runs, then that Option is a named injection probe and the report shows whether scores moved"
tasks:
  - skills/arpeggio-scoring/SKILL.md
  - evals/arpeggio-scoring/sample (synthetic Options, Rubric, hand labels)
  - runner (dry run by default) and pure analysis with tests
  - README with method; results committed after Stephen runs it live
---

## Intent
Measure, in public and repeatably, how consistently an agent scores options with Arpeggio's scoring skill and how honestly it says when it is guessing, so the claim "agents can do this judging reliably" is a published number with a method anyone can rerun, not an assertion.

## Notes
- The default is 20 runs per Option. Who pays for live runs and with which model is Stephen's call at run time (D-20); the plan proposes the cheapest way that keeps the numbers meaningful.
- Dry runs and local runs need only ARP-0003; live runs through the public Tools need staging (ARP-0005) or production.
- The eval measures the skill and model, not Arpeggio's arithmetic, which ARP-0001's property tests already pin down.
- An injection probe in the sample doubles as a regression check for the skill's instructions.

## Out of scope
Changing the skill to chase a number without recording why in the PR notes.
