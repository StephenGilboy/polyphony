# ARP: Arpeggio

The ranking Motif (bounded context **Ranking**, D-31). Called Job Ranker until D-70. A general-purpose, open-source rubric ranker: write down what matters as weighted criteria and must-haves, score each option, and get a ranked list that says why. An arpeggio plays a chord's notes one at a time, in order; Arpeggio plays your options back one at a time, best first.

It is the first app Motif, the first Motif with a Rust core (D-24), and the first with Private scopes (O1).

## Shape (D-70 to D-74)

- **The rules are pure Rust (D-24, D-73).** `arpeggio-core` holds the Rubric, its validation, scoring, must-have gates and ranking, with property tests for every rule. It reaches the Worker as WASM through `arpeggio-wasm`. The Worker is TypeScript: a functional core over the WASM in an imperative shell (D-30).
- **Arpeggio does the arithmetic; the caller does the judging (D-73).** No model runs in Arpeggio and it fetches nothing. The caller's model (or the person) reads an option and proposes Criterion scores 0 to 5, each with a short Evidence quote and a Guess flag when nothing supports it. Arpeggio checks them, totals them exactly and ranks. Numeric criteria (a price, a battery life) are computed from the option's own numbers, never judged.
- **Public use is stateless (D-71).** With the Public scope `arpeggio:rank`, a Visitor's client sends a Rubric and its Options in each call and gets back the Ranking and the reasons. Nothing they send is stored or logged beyond the standard call line.
- **Saved Shortlists are the Owner's alone (D-72).** With Private scopes `arpeggio:read` and `arpeggio:write`, Stephen's client keeps Shortlists (a Rubric, its Options and their Criterion scores) in Arpeggio's own D1 in production. The code is public; the data never enters the repo. Staging holds synthetic Shortlists only.
- **Every answer names its Rubric version** (a content hash of the canonical Rubric), so a Ranking can always be traced to the exact rules that produced it.
- **Measured, in public (D-74).** A Scoring consistency eval runs an agent's scoring of a synthetic sample many times and publishes how often it agrees with itself and how honestly it marks Guesses, with the method and results in the repo.

## Stories

| Id | Title | Tier | Depends on |
| --- | --- | --- | --- |
| ARP-0001 | Rubric and Ranking core: validation, exact scoring, must-haves, tiers and explanations | mid (top plan review) | CTR-0001 |
| ARP-0002 | `arpeggio-wasm` and the TS binding the Worker uses | mid (top plan review) | ARP-0001, CTR-0003 |
| ARP-0003 | Arpeggio Worker: stateless public Tools under `arpeggio:rank` | top | ARP-0002, MOT-0001 |
| ARP-0004 | Saved Shortlists: Owner-only Tools over Arpeggio's D1 | top | ARP-0003, CTR-0005 |
| ARP-0005 | Arpeggio behind Cadence on staging, deployed by the pipeline, with live checks | top | ARP-0004, CAD-0003, OPS-0003 |
| ARP-0006 | Scoring consistency eval: the scoring skill, a synthetic sample, 20 runs, published results | mid (top plan review) | ARP-0003 |

ARP-0001 touches only its own crate and `Cargo.lock`, so it can run beside the Counterpoint chain as soon as the Orchestrator places it. Production for the public Tools follows CAD-0005 (the first production deploy of `/mcp`); the Owner Tools also need the Owner's second factor (FER-0007) live, since they are Private scopes (D-34).

## Tools (best guess; the plans settle them)

Public, `arpeggio:rank` (stateless, D-71):

| Tool | Arguments | Returns |
| --- | --- | --- |
| `arpeggio.rank` | `rubric`, `options` | the Ranking: each Option's place, Tier, Total, failed or unknown Must-haves, missing criteria and Guess count; the Rubric version |
| `arpeggio.explain` | `rubric`, `options`, `option` | one Option's breakdown: each Criterion's score, weight, contribution, Evidence and Guess flag, and each Must-have's result |
| `arpeggio.check_rubric` | `rubric` | the canonical Rubric and its version, or every problem with its path |
| `arpeggio.example` | none | a small synthetic Rubric and Options (choosing a laptop) showing every feature |

Private (Owner only, D-72):

| Tool | Scope | Does |
| --- | --- | --- |
| `arpeggio.shortlists` | `arpeggio:read` | lists the Owner's Shortlists with counts and last change |
| `arpeggio.shortlist_rank`, `arpeggio.shortlist_explain` | `arpeggio:read` | as `rank` and `explain`, over a saved Shortlist |
| `arpeggio.shortlist_create`, `arpeggio.rubric_update` | `arpeggio:write` | create a Shortlist; replace its Rubric (with the revision it expects) |
| `arpeggio.option_add`, `arpeggio.option_archive` | `arpeggio:write` | add an Option (label, optional https link, numbers, notes); archive one |
| `arpeggio.scores_propose`, `arpeggio.score_set` | `arpeggio:write` | record an agent's proposed scores with Evidence and Guess flags; record a person's score, which later proposals never overwrite |

## Not in this epic

- Fetching pages, scraping or reading links. The caller's client reads an option; Arpeggio never makes an outbound request (no SSRF surface).
- A model inside Arpeggio, or "what would change this ranking" suggestions.
- Public saved lists or per-Visitor storage (D-71).
- An interactive ranked-table UI in the chat client: that builds on the Motif UI stories (epic MUI) when they exist.
- Import from a spreadsheet file. The Owner's client adds Options through the Tools.
- Anything about what the Owner ranks. That is data in production D1, never in this repo (D-06, D-72).

## Contract needs

Like Tonic, Arpeggio would use Tool `annotations` (`readOnlyHint` on the public and read Tools), an `outputSchema` and `structuredContent` (FU-011). It works with JSON in one text block until they land. Private scopes need CTR-0005's `grantable_scopes`.
