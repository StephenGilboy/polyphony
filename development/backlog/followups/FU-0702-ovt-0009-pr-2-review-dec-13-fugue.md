---
id: FU-702
picked_up_by: "FUG-0015"
release: FUG-0015
status: "open"
---

OVT-0009 PR 2 review (Dec 13): Fugue's facts in `overture/src/domain/legal/facts.ts` say it stores nothing about you. When FUG-0005/FUG-0007 write responses, reactions or votes, update Fugue's facts and the retention table in the same PR (the facts test only checks that each Worker has an entry).

FUG-0005 (Dec 19): Fugue isn't deployed while Overture is, so the facts change lands with FUG-0011, which deploys Fugue: its acceptance line "Fugue's legal facts and retention table describe Responses, Reactions, Votes and the Send log before Fugue deploys".
