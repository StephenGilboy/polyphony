---
group: "2026-12-07 Fugue"
---

### D-116 Agents follow along with a Feed cursor; feeds for everything else [PROPOSED 2026-12-07]
- `fugue.latest` takes an optional **Feed cursor** (opaque, signed, carries a time and sequence) and returns what was published since: Posts, Notes and newly featured Responses, newest first, capped per page, with a new cursor. An agent that keeps the cursor sees each item once. `fugue.read` returns one Post as data (its Blocks, Polls with counts, featured Responses, its Content licence) plus a fixed sentence, addressed to the person, on how to answer. Nothing in a Tool result is phrased as an instruction to a model (B6).
- `fugue.search` finds Posts and Notes by words, using D1's full-text search (FTS5) over published text only, rebuilt from each accepted Post index. Semantic search ("ask the blog") with Cloudflare Vectorize waits until there are enough Posts to need it (FU-180); a reader's own model already does the reasoning over what `fugue.read` returns.
- Overture serves the same Feed as Atom and JSON Feed (D-117).
- Push to agents that keep a connection open (MCP `subscriptions/listen` with a resource subscription, spec 2026-07-28) waits until Cadence can hold long-lived streams (FU-173).
*Why:* agents don't need push to stay current; a cursor is stateless for Fugue, cheap, and works in every client today.
