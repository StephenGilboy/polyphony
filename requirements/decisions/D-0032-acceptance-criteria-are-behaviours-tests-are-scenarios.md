---
group: "2026-12-06 principles"
---

### D-32 Acceptance criteria are behaviours, tests are scenarios [PROPOSED 2026-12-06, applies P-3, amends D-21]
Every acceptance line states one observable behaviour in domain language. Where it fits, it is written Given/When/Then. Its test is written first and named for the behaviour (TS: `describe` the context and situation, `it` the outcome; Rust: `given_..._when_..._then_...` or a module per situation). Property tests state the rule they protect in their name. There is no coverage target; a reviewer asks "which behaviour does this test pin down?" of any test that can't answer it.
*Why:* P-3: tests should say what the system does, not how much of it ran.
