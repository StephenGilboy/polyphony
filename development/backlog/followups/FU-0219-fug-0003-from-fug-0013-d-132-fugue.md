---
id: FU-219
picked_up_by: "FUG-0003"
status: "closed: FUG-0003 (`feed_log` with partial unique indexes per Post feed revision and per Note, a stored generation per entry; one stale retry, no append on `feed_tail_after_now`)"
---

FUG-0003, from FUG-0013 (D-132): fugue.latest pages by feed time, once per feed entry; append the feed log only through `feed_candidates` and `feed_append`; D1 `UNIQUE(slug, feed_revision)` for Post entries and a stored index generation per entry; on `stale_index` reload the signed index and retry once, else answer an error with no cursor change; on `feed_tail_after_now` don't append, retry later.
