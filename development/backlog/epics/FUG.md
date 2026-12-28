# FUG: Fugue

The writing Motif (bounded context **Publishing**, D-110). Not a traditional blog: Stephen states a subject, in a Post or a Note, and readers' agents answer it. Hate and spam are dropped without a word; constructive answers are collected for Stephen; only the ones he features, from senders who agreed, are ever heard by anyone else. In a fugue one voice states a subject and the others answer and develop it.

It is the second Motif a Visitor can write to (after Antiphon), the first whose Visitors' words can become public (D-115), and the first with web pages of its own in Overture (D-117). Every story is at a trust boundary (B15, B16); the web pages also take strangers' clicks.

## Shape (D-110 to D-119)

- **Writing that can ask back (D-111).** Posts and Notes are a closed set of Blocks checked in Rust: Text (a Markdown subset, no HTML), Code, Quote, **Prompt** (a question to readers) and **Poll**. Every surface renders the same checked tree.
- **Signed Posts, confirmed Notes (D-112).** Posts come from Stephen's private content source, signed and published as versions with a signed Post index, staging first, production with his approval (Tonic's D-48 pattern). Notes come from his own client and publish only after he confirms the exact text.
- **Agents answer (D-113).** `fugue:respond` (Public) appends the caller's own Response, after the person accepts it in their client where it supports elicitation, and sets the caller's one Reaction per Post and one Vote per Poll; a sender can withdraw their own Response. The chat model never gets it: chat and web visitors answer through a send card or page buttons, keyed by their chat session (they share one Subject), and their Reactions and Votes are tallied apart from verified ones.
- **Dropped on the floor (D-114).** A safety classifier and a sorter, both Workers AI with no Tools, feed a pure Rust rule: Dropped (text deleted, sender never told), Held (unsure, failed or over cap) or Collected. Civil disagreement is never dropped; an eval set proves it. Repeat offenders are muted.
- **Stephen chooses what's heard (D-115).** Private by default. He features Responses whose sender consented in a confirmation they made themselves, from his own client; lists show summaries, never raw text; a daily Digest email tells him what's new.
- **Agents follow along (D-116).** `fugue.latest` with a Feed cursor; Atom and JSON Feed for everything else. Push waits for Cadence streams (FU-173).
- **Hybrid (D-117).** Overture serves `/posts`, `/notes` and the feeds as pages with Markdown twins, read through a read-only PublicChat method. No comment box: "answer with your agent" or "answer in the chat". MCP App views for the post and Stephen's responses list are parked (D-434).
- **Personal data, kept briefly (D-118).** Dropped text is never kept; the rest is purged on a schedule; Forget me reaches Fugue.
- **Non-commercial (D-119, D-130).** Posts and Notes are CC BY-NC-SA 4.0; every answer, page and feed says so; robots.txt carries Content Signals with `ai-train=no`.

## How a Response flows

```
reader's agent ──fugue.latest(cursor)──▶ new Posts ──fugue.read──▶ Post, Prompts, Polls, featured Responses, licence
   ──fugue.respond──▶ (elicitation: person reviews, edits, accepts, says yes/no to featuring)
   ──▶ stored (own Subject, limits, duplicates) ──▶ fixed acknowledgement
Queue ──▶ safety classifier + sorter (Workers AI, no Tools; daily cap)
   ──▶ fugue-core: Dropped (text deleted, count kept) | Held | Collected
   ──▶ daily Digest to Stephen (Collected, Held)
Stephen's client ──fugue:read_private / write──▶ read, collect/drop Held, feature (consent required), mute, Notes
featured ──▶ fugue.read, /posts/<slug>, feeds ──▶ every Visitor
```

## Stories

The Worker stories share `edge/workers/motif-fugue`, so they run one after another.

| Id | Title | Tier | Depends on |
| --- | --- | --- | --- |
| FUG-0001 | Publishing core: Blocks, the Markdown subset, Posts, Notes, the Post index and the public frame | top | CTR-0001, ANT-0001 (both change `Cargo.lock`) |
| FUG-0013 | Publishing core for readers' words: Responses, the Disposition policy, featuring, limits, Reactions, Votes, the Feed cursor and retention | top | FUG-0001 |
| FUG-0002 | `fugue-wasm` and the TS binding the Worker uses | mid (top plan review) | FUG-0001, FUG-0013, CTR-0003, MOT-0001 |
| FUG-0003 | Fugue Worker: reading Tools over signed Post versions and the Post index | top | FUG-0002, MOT-0001 |
| FUG-0004 | Publish command for Posts: validated, signed, idempotent; staging then production | top | FUG-0003, TON-0003, INFRA-0004 |
| FUG-0005 | Responses, Reactions and Votes under `fugue:respond` | top | FUG-0004 |
| FUG-0006 | Moderation: the Queue consumer, two no-Tool models, Dispositions, muting, the cap and the eval set | top | FUG-0005 |
| FUG-0007 | Stephen's Tools: Responses, featuring, muting, Notes and the daily Digest | top | FUG-0006, CTR-0005 |
| FUG-0008 | Views: the post view and the responses view as MCP Apps (parked, D-434) | top | FUG-0009, MUI-0001, CTR-0008 |
| FUG-0009 | Retention, the daily purge and Fugue's side of Forget me | top | FUG-0007 |
| FUG-0012 | Cadence's PublicChat methods for Fugue's click-only writes (page reads moved to CAD-0011) | top | FUG-0005, OVT-0003, CTR-0005 |
| FUG-0010 | Overture's reading pages, feeds and robots.txt | top | OVT-0010, OVT-0011, CAD-0011, FUG-0011 |
| FUG-0016 | Answering a Post on its page: buttons, tallies, featured Responses and `/notes` (split from FUG-0010) | top | FUG-0010, FUG-0012, FUG-0015 |
| FUG-0017 | A published Post can be kept off the lists; on production before FUG-0010's PR 4 | top | FUG-0014 |
| FUG-0014 | Pages: Owner-written Pages with Slots and Panel Blocks, and `fugue.page` (D-383) | top | FUG-0004, CTR-0009 |
| FUG-0018 | The blog asks the Owner before anything changes in public (D-462) | top | FUG-0014, CTR-0010, CAD-0012, KIT-0002 |
| FUG-0019 | A link that opens one draft for the Owner to read (D-463) | top | FUG-0018, CAD-0011, OVT-0011 |
| FUG-0011 | Fugue behind Cadence on staging, deployed by the pipeline, with live checks | top | FUG-0004, FUG-0005, CAD-0003, OPS-0003, FER-0007, OVT-0009 |

Production follows CAD-0005. Before it, Stephen (HUMAN): completes the content source's bootstrap handover (D-112, like D-48's), and writes and approves the first real Posts.

## Tools (best guess; the plans settle them)

Public, `fugue:read`:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `fugue.latest` | optional Feed cursor, optional kinds | what was published since: Posts (title, summary, slug), Notes, newly featured Responses; a new cursor |
| `fugue.search` | words, optional kinds | matching Posts and Notes with slugs and a short excerpt; D1 full-text search over published text only |
| `fugue.read` | a Post slug | the Post's Blocks, Polls with counts, Reaction counts, featured Responses, licence and how to answer |

Public, `fugue:respond` (never in the chat model Scope set):

| Tool | Arguments | Returns |
| --- | --- | --- |
| `fugue.respond` | Post slug, optional Prompt id, kind, text, optional display name, featuring consent | (after the person accepts the form, where supported) the fixed acknowledgement |
| `fugue.react` | Post slug, Reaction | the Post's Reaction counts |
| `fugue.vote` | Post slug, Poll id, choice | the Poll's counts |
| `fugue.my_responses` | none | the caller's own Responses: Post, sent, received or seen; refused for the shared chat Subject |
| `fugue.withdraw` | a Response reference from `my_responses` | deletes it, unfeaturing first; refused for the shared chat Subject |

Every public answer carries the Content licence and the Source line (D-119, D-130, D-75's mechanics).

Private (Owner only, D-115):

| Tool | Scope | Does |
| --- | --- | --- |
| `fugue.responses` | `fugue:read_private` | Responses by Post, Disposition and state, with kind, stated name, consent and machine summary; never the raw text; dropped counts |
| `fugue.response` | `fugue:read_private` | one Response in full, labelled as the reader's words |
| `fugue.disposition_set` | `fugue:write` | collect or drop a Held Response (by reference) |
| `fugue.feature`, `fugue.unfeature` | `fugue:write` | show or hide a consenting Response under its Post |
| `fugue.state_set` | `fugue:write` | mark seen or handled |
| `fugue.mute`, `fugue.unmute` | `fugue:write` | mute a Response's sender, or undo it (by reference) |
| `fugue.note_draft`, `fugue.note_publish`, `fugue.note_unpublish` | `fugue:write` | Notes; publish asks Stephen to confirm the exact text |

## Trust boundaries

B15 (reader to Fugue) and B16 (Fugue to every Visitor), both added to `development/threat-model.md` with this epic, with a proposed accepted risk for featured Responses. New abuse families: **Moderation evasion and over-blocking** and **Agent-generated volume**.

## Research behind the plan (2026-12-07; each story's plan refreshes it, D-42)

- MCP subscriptions, spec 2026-07-28: `subscriptions/listen` opens a long-lived stream that replaces `resources/subscribe`; `resourceSubscriptions` lists URIs for `notifications/resources/updated`. The reason push is FU-173 and v1 uses a cursor. https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions
- MCP elicitation, spec 2026-07-28 (as Antiphon's epic): form mode, review and edit before accept, servers bind the request to the user.
- Workers AI Llama Guard 3 (`@cf/meta/llama-guard-3-8b`): a safety classifier for prompts and responses that answers safe or unsafe with violated categories. https://developers.cloudflare.com/workers-ai/models/llama-guard-3-8b/
- Workers AI JSON mode (as Antiphon's epic): not guaranteed; a miss is Held, never Collected.
- Cloudflare Content Signals Policy and managed robots.txt: `Content-Signal: search=yes, ai-input=yes, ai-train=no` in robots.txt, with AI crawler blocking on the zone. https://blog.cloudflare.com/content-signals-policy/ and https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/
- Creative Commons BY-NC-SA 4.0. https://creativecommons.org/licenses/by-nc-sa/4.0/
- OWASP Top 10 for LLM Applications (prompt injection, excessive agency, improper output handling): the reason the moderation models get no Tools and featured text is labelled data.

## Not in this epic

- A comment box, or any web form that posts text without the chat's send card (D-117).
- Email or any message to a reader (D-115).
- Threads of Responses to Responses. Readers answer Stephen, not each other.
- Push to agents (FU-173), syndication to other networks (FU-174), Image and Board Blocks (FU-175).
- What Stephen writes. Posts live in his private content source; Notes and Responses in production D1; never this repo (D-06, D-112).
