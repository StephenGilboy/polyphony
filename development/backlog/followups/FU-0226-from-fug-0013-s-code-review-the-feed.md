---
id: FU-226
picked_up_by: "FUG-0007"
status: "open: FUG-0003's part done (partial unique indexes `feed_log_post` and `feed_log_note`). `feed_log` deliberately has no uniqueness for featured Responses, so a Response unfeatured and featured again can re-enter the feed; FUG-0007 adds its own partial unique index for featured entries (for example per featuring) in a new migration. Never `UNIQUE(kind, item_id)` over all kinds: that would forbid re-featuring and need a table rebuild to undo. Also: a featured latest item carries no slug (the core's shape, FUG-0003 change 15), so a reader's agent can't reach its Post from the feed; FUG-0007 decides whether a featured item carries its Post's slug"
---

From FUG-0013's code review: the feed log's uniqueness is stated for Post entries only (`UNIQUE(slug, feed_revision)`, FU-219). Note ids and featured-Response ids need one too (or a rule on re-featuring after unfeature), so racing isolates can't append the same item twice.
