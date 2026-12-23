---
id: FU-907
picked_up_by: ""
status: "open"
---

The live checks that need a sign-in target nothing, and pass as `none deployed`, unless the run may send a Sign-in mail and Fermata, the capture store and their Motif are deployed. That is right after a deploy, but on the nightly it hides a loss: if the capture store were held, or `live-nightly.yml` renamed (`mailsSignIn` and `runKindOf` match its name), every token check would stop running and the nightly would stay green. Make the nightly fail when a check only it can run targets nothing, and let a deploy's run say "nightly only" instead of `none deployed`.
