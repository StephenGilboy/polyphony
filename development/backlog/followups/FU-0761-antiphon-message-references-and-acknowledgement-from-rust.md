---
id: FU-761
picked_up_by: "ANT-0002 PR 3 or ANT-0003, whichever wires the send first"
status: "open"
---

From ANT-0002 PR 1b's code review. Message references (`AN-` and 13 Crockford characters) are made in TypeScript today; make them in Rust from the Worker's random bytes (an export taking 8 random bytes as hex and answering the `MessageRef`), so the format lives in one place. And `acknowledgement(vocabulary, category, reference)` takes the Category as a string the Worker passes back after the send; take it from the Stored Message (or have `accept_message` answer the acknowledgement), or reword ANT-0002's acceptance line 1 ("no core result is taken back as an input") to say why a Category id is allowed back.
