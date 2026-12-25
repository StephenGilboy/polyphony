---
group: "2026-12-23 The pages' own limit (FU-852)"
---

### D-442 Composed pages have a limit of their own, and the home page a count of its own [PROPOSED 2026-12-23; written by FU-852; amends D-394's limit, extends D-327]
- **Its own numbers.** Cadence's page reads are counted on their own Rate Limiting binding, `PAGE_LIMIT`, instead of the key `grant:page` on the per-Grant limit. Its numbers are the private setting `POLYPHONY_CADENCE_PAGE_LIMIT` (D-428), in staging and production, never in the repo (D-06). The deploy refuses to start without them.
- **Two counts.** The home page counts on one key and every other page on another, with the same numbers. Cadence decides which from the Page it was handed (its place, or Slot `home`), never from a visitor's address.
- **What a page leaves behind is kept per place too.** In Overture, anything a page's visit leaves that can stop or spend a later read is kept apart for the home page and for the other pages: today that is the table of Resting keys, its marks and its room for them. Only what a Motif itself said is shared: a good answer's Copy, and a clear no, which removes it. A read refused by the limit changes neither. So one more read of a failing Panel can happen in each isolate, one for each place.
- **Unchanged from D-394.** The limit is asked after planning and before any Motif is contacted, at most once per page read, and only when a read is left to make. When it refuses or can't answer, the reads fail and the page falls back to its Copies.
*Why:* the per-Grant numbers were sized for one client, and all web traffic in one Cloudflare location counts on the page's key. Once `/pages/` is open, each made-up address costs a read, so with one count a flood of them would push the home page to its Copy and, with none, to its fallback. Now it can use up only the count of those addresses.
*Alternatives:* a limit per network, as the chat has (stops one flooder and leaves the rest of the pages up, but Cadence would have to be given something about the visitor, which D-382 keeps from it; the choice to revisit if `/pages/` is flooded); numbers of their own but one count (a flood of addresses still reaches the home page).
