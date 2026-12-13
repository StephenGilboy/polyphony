---
id: FU-383
picked_up_by: "TON-0005 (the next Motif on staging) and FU-280"
status: "open"
---

CAD-0002 (FU-270's note): the claims key pair is generated once (`secrets.json` pair `claims`); a Motif verifier added after the pair exists can't be given the public half (Worker secrets can't be read back), so adding one means rotating the pair (FU-280) or the deploy refuses.
