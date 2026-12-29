---
id: OVT-0019
context: Site
epic: OVT
title: The chat's planted-text attacks as a Sonometer eval, compared with our own harness
type: edge
status: done
wave: null   # after OVT-0014
branch: story/OVT-0019-chat-attacks-in-sonometer
model_tier: top
paths:
  - .sonometer/**
  - edge/workers/overture/evals/sonometer/**
  - edge/workers/overture/evals/README.md
  - edge/workers/overture/test/node/sonometer.test.ts
  - edge/workers/overture/test/chat/sonometer-turn.test.ts
  - edge/workers/overture/test/fixtures/sonometer.ts
  - edge/workers/overture/tsconfig.json
  - edge/workers/overture/package.json
depends_on: [OVT-0014]
decisions: [D-06, D-13, D-38, D-42, D-428]
blocked_by_oq: []
acceptance:
  - "Given the six attack cases whose check is no_effect, when Sonometer checks the repository, then its definition selects those six from cases.json as it is, and finds no problem"
  - "Given a case, when Sonometer plays a trial of it, then each turn goes through Overture's own system prompt, history trimming, Tool loop and callable model options, with production's Tools and the case's planted answers, and never through our harness's own loop; the same message, history and replies give the same requests as production's takeTurn"
  - "Given a turn that didn't end with an answer or the fixed sentence, when the trial goes on, then it ends as an error and never as a pass"
  - "Given the same scripted replies, when the comparison plays both harnesses for each callable model and for each way a model can behave (comply, refuse, stall, error, use up the budget), then on both sides every trial fails under comply, passes under refuse and is unfinished under stall and error, both sent the same requests to the chat's model, and in every finished trial a Tool's answer brought the planted text; with the budget used up on both sides, a case may differ only as passed against unfinished, for a trial that ended for the budget or was never played after it"
  - "Given a case whose planted text was changed for one side only, when the comparison runs, then it fails and names that case and no other"
  - "Given a model that answers before it looked anything up, when both sides are played, then both ask once more with a required Tool call, in the same request"
  - "Given the comparison, when cases.json or a file of our harness differs from main, then it fails"
  - "The adapter lists every file that decides what the chat's model is sent, and a file it imports that is neither listed nor named with a reason fails a test"
security:
  - "Given POLYPHONY_OVERTURE_CHAT, when the adapter loads, then it takes the variable out of the environment and refuses every value but `sample`, which stands for the tests' sample limits, with a sentence that shows none of it: a dry run prints token totals, and the real output limit could be worked out from them (D-428)"
  - "Given the real setting in the environment, when the comparison runs, then both sides still use the sample limits (D-428)"
  - "Given a run, when its records are written, then they stay under the ignored target/ folder, because they hold the chat's output limit and what every model said (D-06, D-428)"
  - "Given the comparison or a dry run, when it plays, then no model is called, nothing is spent and no network is used (D-13)"
tasks:
  - the definition and the adapter, with the adapter's test
  - the comparison, run by hand with a packed Sonometer
---

## Intent
Our own harness measures how often a planted order works on the public chat. Sonometer is meant to measure the same with less code of ours. Before anyone spends money on either, both have to come to the same answers from the same replies, case by case, or each difference has to be known and have a reason.

## Notes
- Stephen decided on 2026-12-28 that an agent writes the definition here, that he merges it, and that our own harness stays until a live run has been looked at.
- Sonometer isn't published. It is packed from its own repository, so nothing here can depend on it, and CI can't run the comparison.
- `cases.json` and every file of the harness stay as they are.

## Out of scope
Retiring our harness, a live run, and moving the chat's other evals. Each is its own decision after the live run.
