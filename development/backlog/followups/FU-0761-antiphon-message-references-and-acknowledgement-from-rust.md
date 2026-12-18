---
id: FU-761
picked_up_by: "ANT-0002 PR 3 or ANT-0003, whichever wires the send first"
status: "open"
---

From ANT-0002 PR 1b's code review. Message references (`AN-` and 13 Crockford characters) are made in TypeScript today; make them in Rust from the Worker's random bytes (an export taking 8 random bytes as hex and answering the `MessageRef`), so the format lives in one place. And `acknowledgement(vocabulary, category, reference)` takes the Category as a string the Worker passes back after the send; take it from the Stored Message (or have `accept_message` answer the acknowledgement), or reword ANT-0002's acceptance line 1 ("no core result is taken back as an input") to say why a Category id is allowed back.

The same acceptance line has a second case, from PR 2's code review round 1: `notify`'s `state` wire takes back `already`, a `Planned` the core gave earlier. Drift 5 allows it (Worker-counted state that can only move an email to the Owner sooner or later), so reword the line to name both cases and why each is allowed, or take `already` from a stored record.
