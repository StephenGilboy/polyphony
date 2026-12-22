---
id: FU-850
picked_up_by: "OVT-0011"
status: "done (REP-0010, PR 1)"
---

FUG-0014 plan review: Overture's chat names each Tool it used in plain words (`edge/workers/overture/src/domain/chat/phrases.ts`), and `fugue.page` has no entry, so the chat would say "Used a tool". Add "Read a page" when `fugue.page` reaches the chat's Tool list (after FUG-0014 PR 3).
