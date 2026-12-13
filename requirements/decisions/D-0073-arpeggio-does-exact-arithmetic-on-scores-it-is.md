---
group: "2026-12-06 Arpeggio"
---

### D-73 Arpeggio does exact arithmetic on scores it is given; it judges nothing and fetches nothing [PROPOSED 2026-12-06; applies D-24, D-38, D-49]
- A **Rubric** has Criteria and Must-haves. A **Judged criterion** has a weight (whole number 0 to 100) and a one-line meaning of a 5. A **Numeric criterion** maps one of the Option's whole numbers linearly from `zero_at` to `five_at` (which must differ), clamped, in either direction. A **Must-have** has an id and is a minimum Criterion score or a bound on a number.
- **Criterion scores** are whole numbers 0 to 5, each with optional Evidence (a short quote) and a Guess flag, and say who set them (agent or person). A person's score wins over an agent's.
- Every score is held as **Points**, whole hundredths 0 to 500: a Judged score is 100 × the score; a Numeric criterion's Points are floor(500 × (number − zero_at) / (five_at − zero_at)), clamped.
- **Total** = Σ(weight · Points) / (5 · Σ weight), from 0 to 100, kept as an exact rational; a missing score counts as 0 and is listed. Display rounds to one decimal. Guesses count only on Criteria with weight above 0 and only on the score in effect.
- **Tiers:** Passing (every Must-have met), Unknown (none failed, at least one has no data), Failing (any failed). A higher Tier always ranks above a lower one; within a Tier, higher Total, then fewer Guesses, then Option id.
- All of this is `arpeggio-core`, pure Rust with property tests (ARP-0001). Every answer carries its **Rubric version**, the hash of the canonical Rubric.
- No model runs in Arpeggio and it makes no outbound requests. The caller's model reads an Option and proposes scores.
*Why:* rankings that are exact, explainable and reproducible from their inputs; an Option missing data can never outrank one that has it by accident; scoring by the caller's model costs Polyphony nothing and keeps injected text with nothing to act through. Whole numbers and rationals avoid float drift in comparisons.
