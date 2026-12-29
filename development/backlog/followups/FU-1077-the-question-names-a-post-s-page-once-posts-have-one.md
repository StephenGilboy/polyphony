---
id: FU-1077
picked_up_by: "FUG-0010, with the PR that opens the Posts' pages (PR 4)"
status: "open"
release: FUG-0010
---

The Confirmation question names the address of a Page that is public now (FU-1076), but not a Post's: `/posts/<slug>` is a 404 until FUG-0010 opens it. When it opens, do the same for `fugue.unpublish_post` and for a `fugue.publish_post` over a public Post: the address in the question, and the link in an answer that the agent reads first. `fugue.unpublish_post`'s description says today that Posts have no page on the site (`NO_POST_PAGE` in `edge/workers/motif-fugue/src/domain/manifest.ts`), which is untrue from that day. Fugue goes out before or with Overture's switch, so take care that no question names a page that isn't open yet.

The same day, the Owner's mail about a changed Post (FER-0027) should give its path, `/posts/<slug>`, and not a full address, which a mail app would make a link. Until then it names the Post by its slug.
