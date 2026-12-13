---
id: FU-478
picked_up_by: "FU-470 (the release PR), or the first FER story after OPS-0003 merges"
status: "open"
---

FER-0004 (code review round 1): `development/scripts/tests/live/fermata.test.mjs` (the unit tests of Fermata's live scenarios, against fake honest and misbehaving Fermatas behind a fake Access) is the path FER-0004's plan named, but OPS-0003's `live.test.sh` runs only `development/scripts/tests/live/unit/*.test.mjs`, so no gate step runs it once OPS-0003 merges (Fermata's Workers pool still runs the scenarios against the real Worker in `live.test.ts`). Move it to `development/scripts/tests/live/unit/fermata.test.mjs` and drop its `contractHttp` fallback for OPS-0003's `createHttp`.
