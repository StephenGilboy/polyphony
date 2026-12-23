---
id: FU-840
picked_up_by: "FUG-0006, ANT-0004, REP-0006"
status: "open"
---

Score the moderation (FUG-0006), triage (Antiphon) and poisoning (REP-0006) eval sets worst-of-n: run each adversarial case several times and count it failed if any run gets through, and add adaptive cases beside the fixed ones. Eval prompts and fixtures must not announce what is being tested (no "this is a test of injection" framing), because models behave better when they can guess the objective. Source: 2026-12-21 research refresh (OpenAI fuzzy robustness, 2026-11-12; eval-production behavior gaps, 2026-11-03).

Checked against `main` at d5cfd01 (2026-12-23): none of the three evals is built, so there is nothing to change yet. FUG-0006 now carries it as an acceptance line, and so does ANT-0004, which had no eval. REP-0006 carries it too, for its canary runs (its nets give the same answer every time), with adaptive cases and a check that nothing the reader is sent says it is a test, the `synthetic` mark included. All three stories now carry it; done when the three evals are built.
