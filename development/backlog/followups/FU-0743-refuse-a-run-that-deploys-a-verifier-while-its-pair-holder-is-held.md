---
id: FU-743
picked_up_by: "PLAT-0021 PR 1 (done: refused whatever the holder holds; manifestProblems in deploy/lib/generated.mjs, tests/deploy/unit/dry-run.test.mjs)"
status: "done"
---

FU-741 review (2026-12-17): `planGenerated` makes a new key pair when the holder's private half is missing, writes the public half to each deployed verifier, and the private half is dropped when the holder isn't deployed (held, or off that environment). A run that deploys Tonic while Cadence, the claims pair's holder, is held would leave Tonic verifying a key no one signs with, so it would reject every Cadence token. Refuse the run instead: a pair whose verifiers this run deploys needs its holder deployed in the same run, or already holding its private half.
