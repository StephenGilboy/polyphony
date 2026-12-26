---
id: FU-1044
picked_up_by: "The next Repertoire story or fix that touches `new-sites.test.ts`"
status: "open"
---

KIT-0001's local gate failed once (2026-12-26, `edge-test`) in `edge/workers/motif-repertoire/test/new-sites.test.ts`, on code that story doesn't touch. Two tests look for the path `zq` in the whole answer, which also holds each Proposal's random reference (`P-y1dd5fzq8c` that time), so about one run in a hundred fails. Use a longer word that a reference can't hold, such as one with a capital or a hyphen.
