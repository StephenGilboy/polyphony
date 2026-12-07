# ARP: Arpeggio

The ranking Motif (bounded context **Ranking**, D-31). A general-purpose, source-available rubric ranker for any decision that fits the same pattern: write down what matters as weighted criteria and must-haves, score each option, and get a ranked list that says why. An arpeggio plays a chord's notes one at a time, in order; Arpeggio plays your options back one at a time, best first.

It is the first app Motif, the first Motif with a Rust core (D-24), and the first with Private scopes (O1).

## Shape (D-70 to D-75)

- **Everything is a Board (D-71).** A Board is one decision: its own Rubric (the rules) and its own Options and scores (the data). Stephen keeps as many as he likes, each **public** or **private**. Public Boards are ones he chooses to show, such as music he likes for the car; private Boards are never shown to anyone but him. A new Board is private until he publishes it.
- **Visitors read public Boards.** With the Public scope `arpeggio:read`, a Visitor's client can list Stephen's public Boards, see a Board's Rubric and Ranking, and ask why an Option sits where it does. Option notes are the Owner's and never appear in a public view. A private Board is indistinguishable from one that doesn't exist.
- **Visitors can also try it on their own choices.** `arpeggio.rank` takes a Rubric and Options in the call and returns the Ranking, storing nothing (D-71).
- **Every public answer says its source is public (D-75, worded by D-130):** "The source code is public. Please take a look if you're curious how this works." with a link to the repository.
- **Only the Owner writes (D-72).** With Private scopes `arpeggio:read_private` and `arpeggio:write`, Stephen's client creates Boards, edits Rubrics, adds Options, records scores, and publishes or unpublishes Boards. All Boards live in Arpeggio's own D1 in production; the code is public and the data never enters the repo. Staging holds synthetic Boards only.
- **The rules are pure Rust (D-24, D-73).** `arpeggio-core` holds the Rubric, scoring, Must-haves, Tiers, ranking, and which Boards a caller may see, with property tests for every rule. It reaches the TypeScript Worker as WASM through `arpeggio-wasm`; the Worker is a functional core in an imperative shell (D-30), and makes no access decision of its own.
- **Arpeggio does the arithmetic; the caller does the judging (D-73).** No model runs in Arpeggio and it fetches nothing. The caller's model (or the person) proposes Criterion scores 0 to 5 with Evidence and a Guess flag; Numeric criteria are computed from the Option's own numbers. Every answer names its Rubric version.
- **Measured, in public (D-74).** A Scoring consistency eval publishes how consistently an agent scores with Arpeggio's scoring skill and how honestly it marks Guesses.

## Stories

| Id | Title | Tier | Depends on |
| --- | --- | --- | --- |
| ARP-0001 | Rubric and Ranking core: validation, exact scoring, Must-haves, Tiers, explanations, Board visibility | mid (top plan review) | CTR-0001 |
| ARP-0002 | `arpeggio-wasm` and the TS binding the Worker uses | mid (top plan review) | ARP-0001, CTR-0003, MOT-0001 |
| ARP-0003 | Arpeggio Worker: public Boards and try-your-own ranking under `arpeggio:read` | top | ARP-0002, MOT-0001 |
| ARP-0004 | The Owner's Tools: Boards, Rubrics, Options, scores, publishing, private reads | top | ARP-0003, CTR-0005 |
| ARP-0005 | Arpeggio behind Cadence on staging, deployed by the pipeline, with live checks | top | ARP-0004, CAD-0003, OPS-0003, FER-0007 |
| ARP-0006 | Scoring consistency eval: the scoring skill, a synthetic sample, 20 runs, published results | mid (top plan review) | ARP-0003 |

ARP-0001 touches only its own crate and `Cargo.lock`, so it can run beside the Counterpoint chain as soon as the Orchestrator places it. Production follows CAD-0005 (the first production deploy of `/mcp`); the Owner's Tools also need the Owner's second factor (FER-0007) live, since they are Private scopes (D-34). Stephen's real Boards, public and private, are created through the Tools in production after that.

## Tools (best guess; the plans settle them)

Public, `arpeggio:read`:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `arpeggio.boards` | none | the Boards the caller may see: id, title, summary, Option count, last change |
| `arpeggio.board` | `board` | the Board's Rubric, its Rubric version and its Ranking |
| `arpeggio.explain` | `board`, `option` | one Option's breakdown: each Criterion's score, weight, contribution, Evidence and Guess flag, and each Must-have's result |
| `arpeggio.rank` | `rubric`, `options` | try-your-own: the Ranking for the caller's own Rubric and Options, nothing stored |
| `arpeggio.example` | none | a small synthetic Rubric and Options showing every feature, for `arpeggio.rank` |

Every public answer carries the Source line and the repository link (D-75, D-130).

Private (Owner only, D-72):

| Tool | Scope | Does |
| --- | --- | --- |
| `arpeggio.boards`, `arpeggio.board`, `arpeggio.explain` | `arpeggio:read_private` | the same Tools also show his private Boards, and Option notes, when the claims carry it |
| `arpeggio.board_create`, `arpeggio.rubric_update` | `arpeggio:write` | create a private Board; replace its Rubric (with the revision it expects) |
| `arpeggio.board_visibility` | `arpeggio:write` | publish or unpublish a Board (with the revision it expects) |
| `arpeggio.option_add`, `arpeggio.option_archive` | `arpeggio:write` | add an Option (label, optional https link, numbers, notes); archive one |
| `arpeggio.scores_propose`, `arpeggio.score_set` | `arpeggio:write` | record an agent's proposed scores with Evidence and Guess flags; record a person's score, which later proposals never overwrite |

## Not in this epic

- Fetching pages, scraping or reading links. The caller's client reads an Option; Arpeggio never makes an outbound request (no SSRF surface).
- A model inside Arpeggio, or "what would change this ranking" suggestions.
- Boards owned by Visitors, or any Visitor writes (D-71).
- An interactive ranked-table UI in the chat client: that builds on the Motif UI stories (epic MUI) when they exist.
- Import from a spreadsheet file. The Owner's client adds Options through the Tools.
- What any Board contains. That is data in production D1, never in this repo (D-06, D-72).

## Contract needs

Arpeggio would use Tool `annotations` (`readOnlyHint` on the read Tools), an `outputSchema` and `structuredContent` (FU-011, FU-072). It works with JSON in one text block until they land. Private scopes need CTR-0005's policy (FU-071).
