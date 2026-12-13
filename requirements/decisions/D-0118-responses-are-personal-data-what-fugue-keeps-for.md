---
group: "2026-12-07 Fugue"
---

### D-118 Responses are personal data: what Fugue keeps, for how long, and forgetting [PROPOSED 2026-12-07; extends D-39 and D-99]
- Dropped: the Response's text and display name are deleted from D1 in the same step that records the Disposition (the Queue message carries only the reference); a count and a short-lived keyed hash remain.
- Held and Collected: kept for a period set in config, then purged daily; handled Responses sooner. Featured Responses are kept while featured.
- Reactions and Votes are rows keyed by Subject (or chat session) so they can be changed; counts are always derived from the rows, so forgetting a Subject removes their Reactions and Votes from the counts too.
- Forget me (D-39, FU-093) reaches Fugue: every Response, Reaction and Vote of the Subject is deleted, featured ones are unfeatured first (FU-177).
- Fugue's log lines hold request id, Subject hash, Tool, outcome, Disposition, duration and counts, never Response text, display names or Post drafts.
*Why:* least data for the shortest time (D-39); the drop path stores nothing to leak.
