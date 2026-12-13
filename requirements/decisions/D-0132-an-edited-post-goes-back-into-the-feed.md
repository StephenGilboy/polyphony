---
group: "2026-12-07 Fugue moderation and the Feed"
---

### D-132 An edited Post goes back into the Feed only when its edit says so [DECIDED 2026-12-07 by Stephen; mechanics PROPOSED; amends D-116]
- Feed items are ordered by a **feed time**, not by `published`. A new Post enters the Feed once, at publish.
- Saving a revision offers **push to feed**; the publish command's default comes from required Owner config (`feed.push_edits_default`, on or off), and the Owner can override it for each edit. A pushed revision enters the Feed once more, at its own feed time; an unpushed one changes the Post in place and an agent's cursor doesn't see it again.
- The Post index entry records which revision last entered the Feed and when, so the choice is signed with the index and checked in `fugue-core`. A feed time can't be set later than now or earlier than the last entry, so a back- or future-dated edit can't jump the cursor or pin itself to the top.
*Why:* Stephen's words: "so it isn't stuck one way or the other". Typo fixes shouldn't ping every follower; real updates should be able to.
*Alternatives:* edits never re-enter (an update nobody sees); every edit re-enters (noise).
