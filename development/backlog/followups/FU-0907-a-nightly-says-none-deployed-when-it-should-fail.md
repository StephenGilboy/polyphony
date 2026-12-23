---
id: FU-907
picked_up_by: ""
status: "open"
---

The live checks that need a sign-in target nothing, and pass as `none deployed`, unless the run may send a Sign-in mail and Fermata, the capture store and their Motif are deployed. That is right after a deploy, but on the nightly it hides a loss: if the capture store were held, or `live-nightly.yml` renamed (`mailsSignIn` and `runKindOf` match its name), every token check would stop running and the nightly would stay green. Make the nightly fail when a check only it can run targets nothing, and let a deploy's run say "nightly only" instead of `none deployed`.

The attack chain can also lose its own alarm. If production takes the staging token and a later staging request in the same chain gets no answer, the `catch` in `attackChain` (`development/live/attack/scenarios.mjs`) drops every step, and `attack.audience` says "not reached: a request failed" instead of "production ACCEPTED the staging token". The run is still red, but the alarm is lost until the next run. Keep the steps already reached when the chain breaks.
