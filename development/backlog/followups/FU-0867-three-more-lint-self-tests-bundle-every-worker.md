---
id: FU-867
picked_up_by: "Its own fix PR"
status: "done (fix PR: the three self-tests no longer bundle the real Workers)"
---

FU-820 stopped the boundary-lint self-test in `gate.test.sh` from bundling every real Worker each time it runs `edge-lint`. Three other scenarios there plant code in a fixture Worker that the resolving domain-import check never looks at, and paid the same cost: domain code hidden from or escaping the lint (230 s in CI), Worker source that imports the testkit or test code (181 s), and domain code planted in a tracked `node_modules` or under an upper-case extension (162 s). None had timed out, but each grew with every Worker added.

The fix uses FU-820's helper in all three, and checks after every `edge-lint` run in the four scenarios that no real Worker was bundled. Done when merged.
