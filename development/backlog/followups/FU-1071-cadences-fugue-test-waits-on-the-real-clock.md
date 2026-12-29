---
id: FU-1071
picked_up_by: "Its own fix PR, or the next story that touches Cadence's registry read"
status: "open"
---

`edge/workers/cadence/test/fugue.test.ts` reads Cadence's registry under its real limit of 2 seconds (`REGISTRY_READ_TIMEOUT_MS`, `edge/workers/cadence/src/domain/limits.ts`). When the machine itself pauses for longer, the read gives up and the test gets a 503 `registry_unavailable`. The first gate run of FER-0013's PR 2b failed there once: nothing at all was printed for 4 seconds, and that one request took 4,085 ms. The next run passed with nothing changed.

Recommendation: let the test decide when time passes, as FU-1055 asks for Overture's KV wait. The real limit stays as it is, and the test of the limit itself keeps its own clock.

The same goes for the other tests of Cadence that hold real time to a limit: Lockdown's answer and the held registry copy in `page_read_security.test.ts`, `registry/snapshot.test.ts`, `registry/breakers.test.ts`, `registry/probe/probe.test.ts` and `node/held_write.test.ts`. None has been seen to fail by chance. FU-1055 did the page reads that did fail on a machine made to pause.
