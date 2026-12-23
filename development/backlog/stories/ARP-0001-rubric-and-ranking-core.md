---
id: ARP-0001
context: Ranking
epic: ARP
title: Rubric and Ranking core - validation, exact scoring, must-haves, tiers, explanations and Board visibility
status: done
type: domain
wave: 3
branch: claude/project-thread-vwog1m
model_tier: mid
paths:
  - crates/arpeggio-core/**
  - Cargo.lock
depends_on: [CTR-0001]
decisions: [D-06, D-10, D-24, D-30, D-31, D-32, D-35, D-70, D-71, D-72, D-73]
blocked_by_oq: []
acceptance:
  - "Every Criterion score is held as Points, whole hundredths from 0 to 500: a Judged score s is 100 times s, and a Numeric criterion's Points are computed as below"
  - "Given a Numeric criterion with zero_at and five_at, when an Option's number is scored, then its Points are floor(500 x (number - zero_at) / (five_at - zero_at)) clamped to 0 to 500, in either direction (lower can be better)"
  - "Given a Rubric and Options, when ranked, then each Total is the exact rational sum(weight x Points) / (5 x sum(weight)), between 0 and 100, and within a Tier Options are ordered by Total, highest first"
  - "Given a Criterion with no score for an Option, or a Numeric criterion whose number the Option lacks, Must-have or not, when ranked, then it counts as 0 Points in the Total and the entry lists it as missing"
  - "Given two Options in the same Tier with equal Totals, when ranked, then the one with fewer Guesses comes first, and then the one with the smaller Option id, so every Ranking is fully determined by its input"
  - "Guesses are counted only on Criteria with weight above 0, and only on the score in effect for that Criterion"
  - "Given a score set by a person and another proposed by an agent for the same Option and Criterion, when ranked, then the person's score is the one in effect and the Explanation says so"
  - "Given an Option that fails a Must-have, when ranked, then it is in the Failing tier, below every Option in the Passing and Unknown tiers, whatever its Total"
  - "Given an Option with no score or number for a Must-have and no failed Must-have, when ranked, then it is in the Unknown tier between Passing and Failing"
  - "Must-haves have ids; every list in a Ranking entry or Explanation (failed, unknown, missing) is sorted by id"
  - "Given two scores for the same Option, Criterion and setter, two Options with the same id, a score for a Criterion the Rubric does not have, or a score for a Numeric criterion, when parsed, then they are rejected naming the path"
  - "Given Options and a Rubric, when check_options reads them, then every problem is returned with its path; given a stored Board, check_board reads it the same way"
  - "The rendered Total is rounded half up to one decimal place for display only; ordering always uses the exact value"
  - "Given a Rubric, when it is checked, then its canonical form sorts Criteria and Must-haves by id and its canonical bytes are returned for the shell to hash into a Rubric version; key order, whitespace and list order don't change them"
  - "Given an invalid Rubric, when it is checked, then every problem is returned with its JSON path and rule, up to MAX_PROBLEMS, after which the last says there were more"
  - "Given a Criterion score marked as a Guess, when explained, then the Explanation shows the Guess flag beside its contribution"
  - "Property: permuting the Options, the Criteria or the Must-haves never changes the Ranking or the Rubric version"
  - "Property: multiplying every weight by the same positive whole number, while every result stays within the weight limit, never changes the Ranking or any Total"
  - "Property: raising a Judged Criterion score that is already present, keeping its Guess flag and setter (numbers are out of this property, since a raised number can fail an at_least or at_most Must-have), never lowers the Option's Total and never moves it down within its Tier; it can move it up a Tier, never down"
  - "Property: every Passing Option ranks above every Unknown Option, which ranks above every Failing Option"
  - "Property: a Criterion with weight 0 that no Must-have names changes no Total, no Guess count and no order (it can still appear in the missing list)"
  - "Property: checking a canonical Rubric returns it unchanged (canonical form is a fixed point)"
  - "Property: at the largest allowed counts, weights and numbers, every intermediate value fits its integer type (the bound is stated in the crate docs and tested)"
  - "Totals are kept in lowest terms, so equal Totals are equal values and serialise identically"
  - "Any Board within every count and length limit, written by serde_json, is within MAX_BOARD_BYTES and is read back by check_board"
  - "Given a public Board, when a caller with arpeggio:read asks, then may_see returns the Public view; given a private Board, then it returns not found, exactly as for a Board that doesn't exist; may_see also takes the configured Owner, and a Board owned by any other Subject is never shown, public or not"
  - "Given a private Board, when its owning Subject, who is the configured Owner, asks with arpeggio:read_private, then may_see returns the Owner view, with Option notes; any other Subject gets not found, whatever its Scopes"
  - "The Public view of a Board has no Option notes, no proposal history and no setter details beyond agent or person; it is built by one function, so no caller can forget a field"
  - "The Public view holds only the score in effect for each Option and Criterion; ranking it gives the same Ranking as the Board"
  - "An Explanation built from the Public view shows overrides_agent false, as the overridden proposal isn't in it"
  - "publish_check walks every text and link field of the PublicBoard type (title, summary, Criterion labels and five_means, number names, Option labels, links and Evidence), so a field added to the Public view is checked without a second list; given any of them holding an email address or a phone number, then it is refused naming the field's path and rule, without echoing the value (D-71)"
  - "The Rubric, Options, Ranking, Explanation, Board, BoardView and RankingError JSON Schemas are exported to schema/ and a test fails when they drift from the types"
security:
  - "Given a Rubric or Options with an unknown field at any depth, when parsed, then they are rejected naming the field's path"
  - "Given more Criteria, Must-haves, Options or Criterion scores than the limits, or a text field longer than its limit, when parsed, then they are rejected before any scoring"
  - "Given a weight, score or number given as a float, a string or NaN, a weight outside 0 to 100, a score outside 0 to 5, or a number outside plus or minus MAX_NUMBER, when parsed, then it is rejected naming the path"
  - "Given every weight at 0, or a Numeric criterion whose zero_at equals its five_at, when the Rubric is checked, then it is rejected, so nothing ever divides by zero"
  - "Given the largest allowed weights, numbers and counts, when ranked, then no arithmetic overflows: rank and explain are total functions over valid input, and the property tests cover the bounds"
  - "Given two Criteria, Must-haves or Options whose ids differ only by case or by look-alike characters, when parsed, then they are rejected; ids are lower-case ASCII and never normalised"
  - "Given text (labels, Evidence, notes) containing control, zero-width, bidirectional-override or tag characters, when parsed, then it is rejected using Counterpoint's refused-character table"
  - "Given a __proto__, constructor or prototype key anywhere, or constructor or prototype as any id, when parsed, then it is rejected"
  - "Given a JSON object with the same key twice at any depth, including after escapes decode, when parsed, then it is rejected naming the path"
  - "Given a link with userinfo, another scheme, whitespace or over the limit, when parsed, then it is rejected"
  - "Given any integer field above 2^53 - 1 in magnitude, or a fraction or exponent form, when parsed, then it is rejected"
  - "Given a key that is not an id, holding control or bidi characters, when it appears in an error path, then it is escaped and cut to 64 characters"
  - "Given JSON nested deeper than MAX_DEPTH, when parsed, then it is rejected before parsing"
  - "Given a malformed owner or Board id, when the error is rendered, then it holds no sample; the Owner's SubjectId never appears in any error or Debug output"
  - "A Rubric, Options or Board can be obtained only from its check function; no public deserialiser or constructor exists"
  - "Given any rejected input, when the error is rendered, then it names the path and rule and echoes at most the first 64 characters of the offending value"
  - "Property: for every Board, Visibility and Scope set, may_see never returns a private Board to anyone but its owning Subject with arpeggio:read_private, and never returns Option notes in a Public view"
  - "Property: for every Board, the Public view's serialised JSON holds no notes, owner or overridden proposal, whatever the Board holds"
  - "Given any Ranking or Explanation, when rendered, then it holds only the caller's own values and Arpeggio's fixed field names, and no sentence addressed to a model"
tasks:
  - crates/arpeggio-core with Cargo.toml using workspace dependencies only (serde, serde_json, schemars, thiserror, proptest for tests) and a path dependency on counterpoint for the refused-character table
  - limits.rs - count, length and number limits; byte caps derived from them as const expressions; MAX_DEPTH and MAX_PROBLEMS
  - json.rs - strict reader (byte cap, depth scan, duplicate and reserved keys) and walk helpers collecting problems with paths
  - ids.rs and text.rs - CriterionId, MustHaveId, OptionId, NumberName, BoardId, Text, Link
  - rubric.rs - Rubric, Criterion (Judged | Numeric), Weight, MustHave; check_rubric returns canonical bytes or every problem
  - option.rs - RankOption (Option is a Rust keyword), CriterionScore with Evidence, Guess and SetBy (agent | person), numbers; check_options
  - score.rs - exact rational Totals, numeric criterion mapping, Tier
  - rank.rs - rank(rubric, options) -> Ranking; explain(rubric, options, id) -> Explanation
  - pii.rs - the email address and phone number net (D-51), with shared test vectors in tests/fixtures/pii_vectors.json
  - board.rs - Visibility, Board, check_board, public_view, BoardView (Public | Owner), OwnerSubject, may_see(board, caller, scopes, owner), publish_check(public view), new_board_id(random)
  - error.rs - one RankingError struct (thiserror) with path, a Rule enum and a capped, escaped sample
  - schema export and drift test; property tests named for the rule they protect
---

## Intent
Give Arpeggio one exact, explainable model of "rank these options against what I care about", and of who may see which Board, so that the same Rubric and Options always produce the same Ranking, every place in it can be explained Criterion by Criterion, Must-haves always dominate, and no input, however large or strange, can make it divide by zero, overflow or say anything but the caller's own data.

## Interface

```rust
// crates/arpeggio-core (from the approved plan)
pub struct CriterionId(String);   // also MustHaveId, OptionId, NumberName: ^[a-z][a-z0-9_]{0,31}$, not constructor or prototype
pub struct BoardId(String);       // 32 lower-case hex characters
pub struct Weight(u8);            // 0..=100
pub struct Score(u8);             // 0..=5, judged criteria
pub struct Points(u16);           // 0..=500 hundredths; judged = 100 * Score

pub struct Rubric { /* private: criteria and must_haves, sorted by id */ }
pub struct Criterion { /* private: Judged { id, label, weight, five_means } | Numeric { id, label, weight, number, zero_at, five_at } */ }
pub struct MustHave { /* private: id and MinScore { criterion, min } | AtLeast { number, value } | AtMost { number, value } */ }
pub struct Options { /* private: Vec<RankOption> */ }
pub struct RankOption { /* private: id, label, link, numbers: BTreeMap<NumberName, i64>, scores */ }
pub struct CriterionScore { /* private: criterion, score, evidence, guess, set_by */ }
pub enum SetBy { Agent, Person }

pub struct Total { /* numerator: u64, denominator: u64, kept in lowest terms */ }
pub enum Tier { Passing, Unknown, Failing }
pub struct Ranking { pub entries: Vec<RankingEntry> }
pub struct RankingEntry { pub place: u32, pub option: OptionId, pub label: Label, pub tier: Tier, pub total: Total, pub failed: Vec<MustHaveId>, pub unknown: Vec<MustHaveId>, pub missing: Vec<CriterionId>, pub guesses: u32 }

pub struct RankingError { pub path: String, pub rule: Rule, pub sample: Option<String> }   // thiserror; Rule is a snake_case enum

pub enum Visibility { Public, Private }
pub struct OwnerSubject(SubjectId);   // the configured Owner, built by the shell from its secret; Debug is redacted
pub enum BoardView { Public(PublicBoard), Owner(OwnerBoard) }   // PublicBoard has no notes, owner or revision field at all

pub fn check_rubric(json: &str) -> Result<(Rubric, CanonicalBytes), Vec<RankingError>>;
pub fn check_options(rubric: &Rubric, json: &str) -> Result<Options, Vec<RankingError>>;
pub fn check_board(json: &str) -> Result<Board, Vec<RankingError>>;
pub fn rank(rubric: &Rubric, options: &Options) -> Ranking;
pub fn explain(rubric: &Rubric, options: &Options, option: &OptionId) -> Result<Explanation, RankingError>;
pub fn public_view(board: &Board) -> PublicBoard;
pub fn may_see(board: &Board, caller: &SubjectId, scopes: &ScopeSet, owner: &OwnerSubject) -> Option<BoardView>;
pub fn publish_check(view: &PublicBoard) -> Result<(), Vec<RankingError>>;
pub fn new_board_id(random: [u8; 16]) -> BoardId;   // randomness passed in (D-03)
```

Limits (criteria, must-haves, options, text lengths, number range) are constants in the crate. They are shape rules, like Counterpoint's 64 KiB manifest cap, not abuse thresholds (D-06), and the Owner's Boards use the same ones.

## Notes
- Numbers are whole numbers in the unit the Rubric chooses (cents, minutes, grams), within plus or minus `MAX_NUMBER`, so there are no floats anywhere. Every score becomes Points (0 to 500), so each Total's numerator is at most 500 x 100 x the Criteria limit and its denominator at most 500 x the Criteria limit; Totals are compared by cross-multiplication, which stays far inside `i64` (the plan states the exact bound), and the Numeric mapping is computed in `i128`.
- The core rejects scores for Criteria the Rubric doesn't have; ARP-0004's shell keeps such scores in storage after a Criterion is removed and passes only the current ones to the core.
- Hashing is the shell's job (Web Crypto, async); the core returns canonical bytes, as Tonic's parser does (TON-0001).
- `SetBy` is what the caller declares. Arpeggio can't prove a person typed a score; it only guarantees a person's score is never overwritten by a later proposal (ARP-0004).
- The core has no clock, no randomness and no IO (D-03). It depends on `counterpoint` for the refused-character table, `SubjectId` and `ScopeSet` only (architecture). Which Boards a caller sees is an access decision, so it lives here, not in the Worker (D-24).
- Examples and test fixtures are invented and generic: laptops, venues, bikes. No personal data (D-06).

## Out of scope
The WASM wrapper (ARP-0002), Tools and their argument schemas (ARP-0003, ARP-0004), storage and revisions (ARP-0003, ARP-0004).
