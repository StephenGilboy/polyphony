---
id: FU-1083
picked_up_by: "FUG-0010, before the PR that opens `/posts` (PR 4)"
status: "open"
release: FUG-0010
---

FUG-0017's code review (PR 1): `/posts` can say that there are no posts while older ones are still listed. It happens when as many of the newest Posts as a page holds were taken off the lists after the Feed held them. `next_page` (`crates/fugue-core/src/feed.rs`) cuts the page first and then passes over the Posts that are off, and Overture asks `fugue.latest` for the first page only. Unpublishing the same Posts does it today. The home page's latest list and the site's feeds ask the same way, so they come out empty too, and a shorter list than there should be is the milder form of it.

Nothing wrong is shown, only too little. But turning a Post off is meant to be ordinary, so settle it before `/posts` opens on production. Two ways, not yet weighed: Fugue fills the first page past what it passes over, within a bound on how much of the log one call reads, or Overture asks again with the cursor. The second doesn't work as the cursor is now: after the first page it gives only what is newer.
