# REP: Repertoire

The lessons library Motif (bounded context **Library**, D-343). Agents working on the Owner's projects look Lessons up before they plan and propose what they learned when a story ends; any Visitor's agent can read what the Owner has published. The **Reading room** keeps private Shelves of working notes (Sketches) that are never published. A performer's repertoire is the body of pieces learned and ready to draw on.

It is the first Motif whose public text is written to be read by other agents *before they act*, so every story is at a trust boundary (B23, B24) and the epic's central rule is that **a Lesson is data, never an instruction** (D-346).

The Owner asked on 2026-12-16 for the build to start while the first production release waits. Stories that only add code (REP-0001 to REP-0006, REP-0008, REP-0011) may start now; nothing reaches staging or production before CAD-0005 (REP-0007 and REP-0010 depend on it), and no story competes with launch work for reviews or merges.

## Owner-only first version (2026-12-20)

The Owner chose on 2026-12-20 to put Lessons the Owner writes on production first, and to bring agents, Groups and the app-only view after. The order is now REP-0003, CTR-0010 (Counterpoint's input-required result), REP-0005 (curation and `import`, Proposal text as a labelled data field, approval in Claude Code's own form), CAD-0012 (Cadence passes the form through, FU-090), REP-0007 (staging, no longer waiting for REP-0011 or OPS-0005), REP-0010 (production, empty library). Then REP-0006's first PR (the net set in the gate), REP-0004 (agents' `propose`, which its last PR opens in production, D-465), REP-0022 (the Shelves, closed in production), the rest of REP-0006 (the reader harness, whose live report is needed before an agent's Proposal can be approved and before the Shelves open, D-432), OVT-0015 (the Owner's approval page, the first place where an agent's Proposal can be approved), REP-0019 (opens the Shelves in production), REP-0011, and REP-0012 (the seed, split from REP-0010) after REP-0009. Every deferred story keeps its intent; only its place in the order moved, except REP-0013 (the app-only Proposal view), which the approval page replaces (D-434).

## A Library that builds on itself (2026-12-23)

The Owner asked whether Repertoire is a collection to learn from or a text list with a search, and chose two additions: **search by meaning** (REP-0016), so a question in anyone's words finds the Lessons that bear on it, then **a Librarian** (REP-0018), which reads across Lessons and proposes combined ones (REP-0017) for the Owner to approve. Its writing must be plain enough for someone who isn't deep in the code. Repertoire still never writes an answer to a visitor: nothing is public without the Owner's Approval. REP-0016 can be built now; REP-0018 waits for the eval set (REP-0006) and, on production, for a place where the Owner can read a whole Proposal (FU-892).

## Shape (D-343 to D-350, D-352)

- **A Lesson (D-344).** Id, title, what happened, what we learned, Applies when, one to three Themes (topics that grow from the published Lessons, D-401), a Basis (measured, observed or judgement), Evidence, a Source label (these grow from the published Lessons too, D-450) and dates. Append-only: a correction is a new Lesson that supersedes the earlier one; the only deletion is a Withdrawal, which leaves a tombstone.
- **Audiences (D-352).** Every Lesson is `public`, `group`, `person` or `owner`. Members join a Group by a single-use Invite under their own SubjectId; a Lesson outside the caller's Audience answers as missing.
- **Scopes (D-345).** `repertoire:read` is Public, and so is `repertoire:join` (a write, kept from the chat). `repertoire:shelf`, `repertoire:propose` and `repertoire:curate` are Private. The Owner's agents hold an Owner Grant narrowed to read, shelf and propose (and, once FER-0025 ships, the Public reads `tonic:read` and `fugue:read`, D-461); only the Owner's own client, with `repertoire:curate`, publishes, by confirming the exact text.
- **Data, never instructions (D-346).** Closed plain text, an injection net in Rust, the Owner's Approval of the exact text, a fixed framing line on every answer, readers we control that weigh Lessons as evidence, a poisoning eval set in the gate, and canary Lessons in a harness that measures how often a real reader does what they say (D-432, `edge/workers/motif-repertoire/evals/README.md`).
- **Keep it shareable (D-347).** A shareable net in Rust, the proposing agent's checklist, a reviewer's read, then the Owner.
- **The Reading room (D-348).** Shelves per project, Sketches up to 4 KiB, never public, same nets, expiring when unread.
- **From the Owner (D-349).** Synthetic samples in the repo; the Owner's Lessons only through propose or import and Approval; no content repository.
- **How agents use it (D-350).** Survey and plan consult it ("Lessons consulted"); plan review checks it's evidence, not orders; PR notes carry zero to two Proposed lessons; the Owner curates weekly.

## How a Lesson flows

```
agent (Agent Grant: read, shelf, propose; D-461 adds two Public reads)
   ──repertoire.search / read──▶ published Lessons, framed as records ──▶ "Lessons consulted" in the plan
   ──sketch_add──▶ the project's Shelf (private; nets run; expires unread)
   ──propose──▶ injection net + shareable net (repertoire-core) ──▶ open Proposal (capped)
Owner's client (repertoire:curate, second factor)
   ──import──▶ both nets ──▶ open Proposal (the Owner's own words, first version)
   ──proposals──▶ references, Themes, Basis, warnings (no agent text) ──proposal──▶ full text (data field; on the approval page, no model reads it)
   ──approve──▶ elicitation: the Owner confirms the exact text ──▶ Lesson L-n (text hash kept)
every Visitor's agent ──repertoire:read──▶ published Lessons + framing line + licence
```

## Stories

| Id | Title | Tier | Depends on |
| --- | --- | --- | --- |
| REP-0001 | Library core: Lessons, Proposals, Supersede and Withdrawal, Shelves and Sketches, the two nets and the Library framing | top | CTR-0001 |
| REP-0002 | `repertoire-wasm` and the TS binding | mid | REP-0001, CTR-0003, MOT-0001 |
| REP-0003 | Worker: reading Tools, Scope policy rows, full-text search | top | REP-0002, CTR-0005, MOT-0001 |
| REP-0005 | The Owner's curation: list, view, Approval of exact text, decline, Withdrawal, import | top | REP-0003, CTR-0005, CTR-0010 |
| REP-0004 | The Owner's agents propose Lessons, with caps | top | REP-0007, REP-0006 PR 1, FER-0007, REP-0014 |
| REP-0022 | The Reading room: Shelves and Sketches, with caps (split from REP-0004, not planned yet) | top | REP-0004 |
| REP-0011 | Audiences: Groups, one-person Audiences, Invites, members, Forget me | top | REP-0004, REP-0022 |
| REP-0013 | The app-only Proposal view (withdrawn, D-434) | top | nothing: not built |
| REP-0006 | The poisoning and privacy eval set, and canary Lessons | top | REP-0003, REP-0007, REP-0014, OVT-0014 |
| REP-0007 | Repertoire on staging, live checks | top | REP-0005, CAD-0012, FUG-0011, CAD-0005, OPS-0003 |
| REP-0008 | Spike: how an agent session holds the Agent Grant | top | FER-0007 |
| REP-0009 | The story process consults the library and proposes Lessons | mid | REP-0007, REP-0008, REP-0004 |
| REP-0010 | Production with an empty library | top | REP-0007 |
| REP-0012 | The Owner's seed Lessons and the seed runbook | top | REP-0010, REP-0009, REP-0014 |
| REP-0014 | Themes grow from published Lessons | top | REP-0005, REP-0007 |
| REP-0015 | Repertoire keeps the Owner's review, and publishes exactly the list a code confirmed (the page is OVT-0015) | top | REP-0004, REP-0014, REP-0020, REP-0021, CAD-0014 |
| REP-0016 | Search by meaning | top | REP-0010, OPS-0008 |
| REP-0017 | Combined Lessons | top | REP-0014 |
| REP-0018 | The Librarian | top | REP-0006, REP-0016, REP-0017, OPS-0008 |
| REP-0019 | The Shelf Tools open on production (not planned yet) | top | REP-0022, REP-0006 |
| REP-0020 | Source labels grow from published Lessons | top | REP-0005, REP-0007, REP-0014 |
| REP-0021 | Evidence sites grow from published Lessons | top | REP-0020 |

REP-0001, REP-0003, REP-0004 and REP-0005 each likely need a chain of two or three PRs under the ~400-line budget; their plans set the split.

## Tools (best guess; the plans settle them)

| Tool | Scope | Does |
| --- | --- | --- |
| `repertoire.search` | `repertoire:read` | published Lessons matching words and optional Themes: id, title, Applies when, Basis, age, state |
| `repertoire.read` | `repertoire:read` | one Lesson in full, framed, with licence and Source line |
| `repertoire.themes` | `repertoire:read` | the Themes on the published Lessons the caller may see, then any configured ones |
| `repertoire.join` | `repertoire:join` (Public write) | redeem an Invite; not in the chat model Scope set |
| `repertoire.shelves`, `repertoire.sketches`, `repertoire.sketch` | `repertoire:shelf` | list Shelves, list a Shelf's Sketches, read one |
| `repertoire.sketch_add`, `repertoire.sketch_delete` | `repertoire:shelf` | add or delete a Sketch |
| `repertoire.propose`, `repertoire.my_proposals` | `repertoire:propose` | propose a Lesson (optionally from a Sketch); list the Proposals agents handed in through any of the Owner's Grants, without title or text (D-420) |
| `repertoire.proposals`, `repertoire.proposal` | `repertoire:curate` | open Proposals without text; one in full, which the asking model reads |
| `repertoire.approve`, `repertoire.decline` | `repertoire:curate` | publish after the Owner confirms the exact text (up to ten); close with a reason |
| `repertoire.withdraw`, `repertoire.import` | `repertoire:curate` | tombstone a Lesson; load a batch as open Proposals |
| `repertoire.audience_set`, `repertoire.groups`, `repertoire.group_create`, `repertoire.invite`, `repertoire.members`, `repertoire.member_remove`, `repertoire.group_close` | `repertoire:curate` | Audiences and Groups (D-352) |

## Trust boundaries

B23 (the Owner's agents to Repertoire) and B24 (Repertoire to every agent that reads a Lesson), added to `development/threat-model.md` with this epic, with two proposed accepted risks. New abuse families: **Library poisoning** and **Instructions smuggled in records**.

## Research behind the plan (2026-12-13; each story's plan refreshes it, D-42)

- OWASP Top 10 for LLM Applications 2026: LLM01 prompt injection (test with adaptive attackers who have read the defence); with 2025's LLM04, data and model poisoning, the reason Lessons are closed text, approved by a person and framed as records. https://genai.owasp.org/llm2026/llm012026-prompt-injection/
- MCP elicitation, spec 2026-07-28 (as Antiphon's and Fugue's epics): form mode, the person reviews before accepting; the Approval relies on it.
- MCP Apps and app-only visibility (D-63), for the Proposal view (withdrawn, D-434).
- Cloudflare D1 full-text search with FTS5 (as `fugue.search`).

## Not in this epic

- Visitors' agents proposing Lessons (FU-708) or keeping Shelves (FU-709).
- Web pages for Lessons (FU-710), a feed or cursor (FU-712), an Agent Subject kind (FU-713), Shelves shared with a Group (FU-716), and the Librarian's other duties (FU-718). v1 starts the Librarian's job: `propose` returns likely duplicates.
- The Owner's real Lessons: they live in production D1, never this repo (D-349).
