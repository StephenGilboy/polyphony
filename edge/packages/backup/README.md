# @polyphony/backup

How a component copies its own data and how that copy is judged and put back (OPS-0005; D-396 to D-399). Each data Worker hands its copy over through its `Backup` entrypoint, and the `backup` Worker (`edge/workers/backup`) collects them every night, on staging so far. Nothing restores one yet.

- **A component's declaration** (`edge/workers/<name>/src/shell/backup.ts`) says what is copied, what isn't and why. A new table or a new generated secret that no declaration mentions fails this package's tests. So does a new kind of key in the OAuth library, as long as its source spells it as today's are: a text or a template that starts `word:`. Any other new kind of key, in any store, fails the copy itself, because a store is listed whole.
- **Making a copy:** `copyComponent` reads each store, seals it with [age](https://age-encryption.org) to every recovery key, and gives a signed index last. Any failure throws before the index, so half a copy is never one. `copyReader` hands the files over one at a time, and says why it stopped only in this package's own words.
- **Limits:** a store is read whole, into a Worker's 128 MB. One whose copied data, with an allowance for each value or key, passes `READ_BYTES` (8 MiB) fails the copy, and over half of that is reported each night. A store marked `spareWhenTooLarge` is left out instead, and the signed index says so: only Fermata's client registrations, which anyone can add to, so that filling them can't stop the rest from being copied.
- **Judging a copy:** `verifyIndex`, `missingPart` and `chooseCopy` pick the newest usable one; `judgeStore` says whether a store was lost; `shrunkStores` names what lost over half its data since the last copy; `setsToPrune` says which sets may go. None of them needs a key that opens a copy.
- **Putting it back:** `planRestore` gives the statements for a D1, in the only order its triggers allow; `liveEntries` gives the KV entries that haven't expired.

A sealed part opens with the standard tool too: `age -d -i key.txt 0-d1.age`.
