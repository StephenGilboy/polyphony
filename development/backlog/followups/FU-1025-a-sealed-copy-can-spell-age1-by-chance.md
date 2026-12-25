---
id: FU-1025
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The backup test "every part is age ciphertext, and nothing they see holds a value, a stored key or a secret" (`edge/packages/backup/test/copy.test.ts`) looks for `age1`, the start of a public recovery key, anywhere in a sealed copy. A sealed part holds thousands of characters of random base64, which spell those four letters in about 1 run in 1,600, so any PR's checks, or `main`'s, can go red by chance.
