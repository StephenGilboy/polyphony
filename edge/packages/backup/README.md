# @polyphony/backup

How a component copies its own data and how that copy is judged and put back (OPS-0005; D-396 to D-399). Nothing runs it yet: the entrypoints and the nightly Worker come in the story's next parts.

- **A component's declaration** (`edge/workers/<name>/src/shell/backup.ts`) says what is copied, what isn't and why. A new table, a new generated secret or a new kind of key in the OAuth library that no declaration mentions fails this package's tests. A new kind of key in Tonic's or Fugue's store fails the copy itself, because a store is listed whole.
- **Making a copy:** `copyComponent` reads each store, seals it with [age](https://age-encryption.org) to every recovery key, and gives a signed index last. Any failure throws before the index, so half a copy is never one.
- **Judging a copy:** `verifyIndex`, `missingPart` and `chooseCopy` pick the newest usable one; `judgeStore` says whether a store was lost; `setsToPrune` says which sets may go. None of them needs a key that opens a copy.
- **Putting it back:** `planRestore` gives the statements for a D1, in the only order its triggers allow; `liveEntries` gives the KV entries that haven't expired.

A sealed part opens with the standard tool too: `age -d -i key.txt 0-d1.age`.
