---
id: FU-744
picked_up_by: "KIT-0007, for added Motifs"
status: "open"
---

FU-741 review (2026-12-17): a pair's public half is a write-only Worker secret, so a Worker that joins an environment after the pair exists (Echo in production, a new Motif) can't be given it, and the deploy refuses until the pair is rotated (FU-270). Consider publishing the verifying keys as a JWK Set (for example Cadence serving its claims keys, or the deploy storing the public set where it can read it back), so a new verifier gets the current set without a rotation.
