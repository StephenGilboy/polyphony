---
id: FU-840
status: "open"
---

Score the moderation (FUG-0006), triage (Antiphon) and poisoning (REP-0006) eval sets worst-of-n: run each adversarial case several times and count it failed if any run gets through, and add adaptive cases beside the fixed ones. Eval prompts and fixtures must not announce what is being tested (no "this is a test of injection" framing), because models behave better when they can guess the objective. Source: 2026-12-21 research refresh (OpenAI fuzzy robustness, 2026-11-12; eval-production behavior gaps, 2026-11-03).
