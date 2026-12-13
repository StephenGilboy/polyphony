---
id: FU-626
picked_up_by: "PLAT-0014 PR 3"
status: "done: PR 3 judges a move that changes test-ness or language as a new file, reads type changes, puts the rules file's rule first, counts `it.skip(` as a test function, and runs the workflow's copy loops in `review-proof.test.sh`"
---

PLAT-0014 PR 2 code review round 2: a file renamed unchanged from a path the map doesn't judge (not a test, not Rust) into a test path keeps markers it already held, and a test file replaced by a symlink is not read. Treat a rename that changes test-ness or language as added, and read type changes. Also: the `development/review/*` rule shadows `risk-paths.toml`'s own reason; the suite doesn't run the workflow's recursive copy loop; changing `it(` to `it.skip(` also warns "test function removed".
