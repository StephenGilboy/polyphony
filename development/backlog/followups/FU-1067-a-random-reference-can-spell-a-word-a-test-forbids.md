---
id: FU-1067
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

A Repertoire test says an import's answer never holds `zq`, part of a link it sent (`edge/workers/motif-repertoire/test/new-sites.test.ts`). The answer also gives each Proposal's random reference, and one came out as `P-kzqa4c60e5`, so `main`'s check went red on 40c8334 with nothing broken. That happens in about 1 run in 57. Three tests of new Themes and Source labels look for `zebra` or `ebra` in answers the same way, with a far smaller chance.
