---
id: FU-1084
picked_up_by: "FUG-0010 PR 4"
status: "open"
release: FUG-0010
---

OVT-0016's lines for a Post (its description, dates, data and own picture) hold in tests, but no deployed site has shown them: the blog is closed until FUG-0010's PR 4. `overture.page-heads` and `production.page-heads` read the newest Post by themselves once `/posts` answers. Close this when staging's has passed with a published Post there, and ask production for one Post's `.png` after its deploy: a 200 and a PNG.
