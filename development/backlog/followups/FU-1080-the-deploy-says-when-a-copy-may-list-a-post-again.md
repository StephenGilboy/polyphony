---
id: FU-1080
picked_up_by: "OPS-0005's PR 8, or the next story that changes how a deploy reports lost data"
status: "open"
---

FUG-0017's plan review: when Fugue's bucket and database are both lost, the nightly copy brings back the marks of its own day, so a Post turned off since then is listed again as soon as Fugue answers. `restore.md` tells the Owner at the line `its posts store is lost`. Let `production-plan` print it too, when both stores are lost, so that it can't be missed. The same will hold for Pages once OVT-0002 gives them the mark.

There is a second way old marks come back. When only the bucket is lost and the copy is older than the last change, the deploy refuses that copy. The way out is then OPS-0005's PR 8, which puts both stores back to one copy, its marks included. Fugue has no index at that point, so `fugue.posts` can't be asked first. So PR 8's command should print the same warning whenever it puts back an older Post index, not only when both stores are lost.
