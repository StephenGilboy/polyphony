---
group: "2026-12-28 Keeping a Post off the lists (FUG-0017)"
---

### D-466 Whether a Post is on the lists is in the signed Post index, and a Post that is off isn't in the Feed until it is turned on [PROPOSED 2026-12-28; written by FUG-0017; amends D-132; extends D-462; carries out D-438's switch]
- **The mark.** A Post's entry in the signed index, published or unpublished, may hold `discoverable`, written only as `false`. Without it the Post is listed. Only the Owner's own choice changes it: a new version, a change to another Post, an unpublish and a rollback to the first Fugue that knows it all keep it.
- **What off covers.** `fugue.latest` and `fugue.search`, and so the home page's latest list, `/posts`, the feeds and the Sitemap made from them. `fugue.read` and the Post's own page still show it to anyone with its address or slug (D-438).
- **The Feed (amends D-132).** A Post enters the Feed when it is first listed, not always when it is published. One the Feed already held goes back to its old place. One it never held goes on top, and shows its own publish day, or the last listed item's day if that is later.
- **Asking (extends D-462).** Turning a published Post on or off asks the Owner first, with or without a new version, and the question names that change. A yes for one value doesn't work for the other.
- **The Owner can see it.** `fugue.posts`, for the Owner's `fugue:read_private` only, says which Posts are off. No public answer does.

*Why:* the index is what decides what is public, it is signed, and every reader of it already checks it. A Post that takes no place in the Feed while it is off can be shared quietly first and announced later.
*Accepted risk (proposed):* a Fugue from before the mark refuses an index that holds one, so once a Post is off a rollback must leave the first of FUG-0017's changes in, or no Post can be read. If Fugue's bucket and database are both lost, the copy brings back the marks of its own day, and a Post turned off since is listed until it is turned off again.
*Alternatives:* the mark in the Post's text (a new revision for each change, and readers would see it); a table in D1 (not signed); putting a Post turned on later at the place of its publish date (agents that follow the blog would never hear of it).
