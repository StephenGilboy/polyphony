---
group: "2026-12-23 Reading pages (FUG-0010)"
---

### D-438 Reading pages and feeds show the newest Posts, and a published Post is listed unless the Owner turns it off [PROPOSED 2026-12-23; written by FUG-0010; the two looks and summary feeds DECIDED by Stephen 2026-12-23; amends D-117]
- **Looks, decided by Stephen on the board:** `/posts` as dated rows with a summary, a Post in one column.
- **Feeds hold a title, a summary and a link,** decided by Stephen: not the full text.
- **The newest only.** `/posts` and the feeds hold what `fugue.latest` answers, and the list always says that older Posts keep their address. A listing of all Posts is FU-931.
- **Listed by default (PROPOSED).** Asked about **Pages** on 2026-12-23, Stephen said: "They should be marked crawlable by default." Using that for Posts is our reading; he accepts it by merging this. It comes with a way to turn a Post off (FUG-0017), which is on production before the pages open there, and he sees the titles first.
- **What off doesn't do.** The Post stays public at its address, a crawler that finds a link can index it, and nothing is taken back from a feed reader or agent that already has it. The same holds for an unpublished Post in a feed reader: no server can undo that.
- **When it can't be shown:** 503 with Retry-After, for a page and for a feed, and never an empty feed, which a reader app would take as "everything was removed". 404 only for Fugue's own not-found, or where the pages aren't offered. Copies follow D-395 and D-402.
- **Answering waits.** The pages promise no way to answer until readers' Responses are open; buttons, tallies, featured Responses and `/notes` are FUG-0016.
*Why:* reading needs nothing that isn't built, and answering does. A page that says it holds the newest is true whatever Fugue leaves out.
*Alternatives:* cards, or titles only; facts beside the text; full text in feeds (one read per Post on each poll); listing only the Posts the Owner marks.
