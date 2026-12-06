---
id: ARP-0001
context: Ranking
epic: ARP
title: Rubric and Ranking core - validation, exact scoring, must-haves, tiers and explanations
type: domain
wave: 3
branch: story/ARP-0001-ranking-core
model_tier: mid
paths:
  - crates/arpeggio-core/**
  - Cargo.lock
depends_on: [CTR-0001]
decisions: [D-06, D-24, D-30, D-31, D-32, D-35, D-70, D-73]
blocked_by_oq: []
acceptance:
  - "Given a Rubric and Options whose every Criterion is scored, when ranked, then each Total is 100 times the weighted sum of Criterion scores divided by 5 times the sum of weights, and Options are ordered by Total, highest first"
  - "Given two Options with equal Totals, when ranked, then the one with fewer Guesses comes first, and then the one with the smaller Option id, so every Ranking is fully determined by its input"
  - "Given an Option that fails a Must-have, when ranked, then it is in the Failing tier, below every Option in the Passing and Unknown tiers, whatever its Total, and its Ranking entry names each failed Must-have"
  - "Given an Option with no score or number for a Must-have's Criterion, when ranked, then that Must-have is unknown, the Option is in the Unknown tier between Passing and Failing, and the entry names it"
  - "Given an Option missing a score for a Criterion that is not a Must-have, when ranked, then that Criterion counts as 0 and the entry lists it as missing"
  - "Given a Numeric criterion with zero_at and five_at, when an Option's number is scored, then the score is the exact linear value between them clamped to 0 to 5, in either direction (lower can be better)"
  - "Totals and comparisons are exact rationals; the rendered Total is rounded to one decimal place only for display"
  - "Given a Criterion score marked as a Guess, when explained, then the Explanation shows the Guess flag beside its contribution, and the Ranking entry counts it"
  - "Given a Criterion score set by a person and another proposed by an agent for the same Criterion, when ranked, then the person's score is used and the Explanation says so"
  - "Given a Rubric, when it is checked, then its canonical bytes are returned for the shell to hash into a Rubric version, and two Rubrics that differ only in key order or whitespace have the same canonical bytes"
  - "Given an invalid Rubric, when it is checked, then every problem is returned with its JSON path and rule, not only the first"
  - "Property: permuting the Options or the Criteria never changes the Ranking"
  - "Property: multiplying every weight by the same positive whole number never changes the Ranking or any Total"
  - "Property: raising one Criterion score of one Option never lowers its Total and never moves it down the Ranking"
  - "Property: every Passing Option ranks above every Unknown Option, which ranks above every Failing Option"
  - "Property: a Criterion with weight 0 has no effect on any Total or the order within a Tier"
  - "Property: checking a canonical Rubric returns it unchanged (canonical form is a fixed point)"
  - "The Rubric, Options, Ranking and Explanation JSON Schemas are exported to schema/ and a test fails when they drift from the types"
security:
  - "Given a Rubric or Options with an unknown field at any depth, when parsed, then they are rejected naming the field's path"
  - "Given more Criteria, Must-haves, Options or Criterion scores than the limits, or a text field longer than its limit, when parsed, then they are rejected before any scoring"
  - "Given a weight, score or number given as a float, a string, NaN, a negative weight, a score outside 0 to 5 or a number outside the declared range, when parsed, then it is rejected naming the path"
  - "Given every weight at 0, when the Rubric is checked, then it is rejected, so no Total ever divides by zero"
  - "Given the largest allowed weights, numbers and counts, when ranked, then no arithmetic overflows: every operation is checked and the property tests cover the bounds"
  - "Given two Criteria or Options whose ids differ only by case or by look-alike characters, when parsed, then they are rejected; ids are lower-case ASCII and never normalised"
  - "Given text (labels, Evidence, notes) containing control, zero-width, bidirectional-override or tag characters, when parsed, then it is rejected using Counterpoint's refused-character table"
  - "Given a __proto__, constructor or prototype key anywhere, when parsed, then it is rejected"
  - "Given any rejected input, when the error is rendered, then it names the path and rule and echoes at most the first 64 characters of the offending value"
  - "Given any Ranking or Explanation, when rendered, then it holds only the caller's own values and Arpeggio's fixed field names, and no sentence addressed to a model"
tasks:
  - crates/arpeggio-core with Cargo.toml using workspace dependencies only (serde, serde_json, schemars, thiserror, proptest for tests) and a path dependency on counterpoint for the refused-character table
  - rubric.rs - Rubric, Criterion (Judged | Numeric), Weight, MustHave, CriterionId, limits; check_rubric returns canonical bytes or every problem
  - option.rs - RankOption (Option is a Rust keyword), OptionId, CriterionScore with Evidence, Guess and SetBy (agent | person), numbers
  - score.rs - exact rational Totals, numeric criterion mapping, Tier
  - rank.rs - rank(rubric, options) -> Ranking; explain(rubric, options, id) -> Explanation
  - error.rs - one RankingError enum with path, rule and a capped sample
  - schema export and drift test; property tests named for the rule they protect
---

## Intent
Give Arpeggio one exact, explainable model of "rank these options against what I care about", so that the same Rubric and Options always produce the same Ranking, every place in it can be explained Criterion by Criterion, Must-haves always dominate, and no input, however large or strange, can make it divide by zero, overflow or say anything but the caller's own data.

## Interface

```rust
// crates/arpeggio-core (best guess)
pub struct CriterionId(String);   // 1..=32 of [a-z0-9_], starts with a letter
pub struct OptionId(String);      // same charset
pub struct Weight(u16);           // 0..=100
pub struct Score(u8);             // 0..=5, judged criteria

pub enum Criterion {
    Judged  { id: CriterionId, label: Text, weight: Weight, five_means: Text },
    Numeric { id: CriterionId, label: Text, weight: Weight, number: NumberName, zero_at: i64, five_at: i64 },
}
pub enum MustHave {
    MinScore  { criterion: CriterionId, min: Score },
    AtLeast   { number: NumberName, value: i64 },
    AtMost    { number: NumberName, value: i64 },
}
pub struct Rubric { criteria: Vec<Criterion>, must_haves: Vec<MustHave> }

pub struct CriterionScore { criterion: CriterionId, score: Score, evidence: Option<Text>, guess: bool, set_by: SetBy }
pub struct RankOption { id: OptionId, label: Text, numbers: BTreeMap<NumberName, i64>, scores: Vec<CriterionScore> }

pub enum Tier { Passing, Unknown, Failing }
pub struct RankingEntry { place: u32, option: OptionId, tier: Tier, total: Total, failed: Vec<MustHaveRef>, unknown: Vec<MustHaveRef>, missing: Vec<CriterionId>, guesses: u32 }

pub fn check_rubric(json: &str) -> Result<(Rubric, CanonicalBytes), Vec<RankingError>>;
pub fn rank(rubric: &Rubric, options: &[RankOption]) -> Ranking;
pub fn explain(rubric: &Rubric, options: &[RankOption], option: &OptionId) -> Result<Explanation, RankingError>;
```

Limits (criteria, must-haves, options, text lengths, number range) are constants in the crate. They are shape rules, like Counterpoint's 64 KiB manifest cap, not abuse thresholds (D-06), and the Owner's Shortlists use the same ones.

## Notes
- Numbers are whole numbers in the unit the Rubric chooses (cents, minutes, grams), so there are no floats anywhere. Totals are rationals compared by checked cross-multiplication in `i128`.
- Hashing is the shell's job (Web Crypto, async); the core returns canonical bytes, as Tonic's parser does (TON-0001).
- `SetBy` is what the caller declares. Arpeggio can't prove a person typed a score; it only guarantees a person's score is never overwritten by a later proposal (ARP-0004).
- The core has no clock, no randomness and no IO (D-03). It may depend on `counterpoint` for the refused-character table only (architecture).
- Examples and test fixtures are invented and generic: laptops, venues, bikes. No personal data (D-06).

## Out of scope
The WASM wrapper (ARP-0002), Tools and their argument schemas (ARP-0003), storage and revisions (ARP-0004).
