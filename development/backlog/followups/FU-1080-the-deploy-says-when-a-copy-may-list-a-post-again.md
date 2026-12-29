---
id: FU-1080
picked_up_by: "OPS-0005's PR 8, or the next story that changes how a deploy reports lost data"
status: "open"
---

FUG-0017's plan review: when Fugue's bucket and database are both lost, the nightly copy brings back the marks of its own day, so a Post turned off since then is listed again as soon as Fugue answers. `restore.md` tells the Owner at the line `its posts store is lost`. Let `production-plan` print it too, when both stores are lost, so that it can't be missed. The same will hold for Pages once OVT-0002 gives them the mark.
