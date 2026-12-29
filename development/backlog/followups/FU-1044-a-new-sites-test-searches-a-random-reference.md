---
id: FU-1044
picked_up_by: "The next Repertoire story or fix that touches `new-sites.test.ts`"
status: "done: #729 (the same fault, as FU-1067)"
---

KIT-0001's local gate failed once (2026-12-26, `edge-test`) in `edge/workers/motif-repertoire/test/new-sites.test.ts`, on code that story doesn't touch. The test of the import's answer ("given links to new sites, then the answer to the import gives each one's place and close known sites, never its name") looks for the path `zq` in the whole answer, which also holds two random references (`P-y1dd5fzq8c` was one), so about 1.7% of runs fail. Use a longer word that a reference can't hold, such as one with a capital or a hyphen. The list's test looks for `zq` too, but its references are fixed, so it can't fail this way.
