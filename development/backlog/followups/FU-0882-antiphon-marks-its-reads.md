---
id: FU-882
picked_up_by: "Antiphon's staging story, before staging binds it"
status: "done: this PR"
---

Antiphon's `intake` and `my_messages` only read, but carry no `readOnlyHint` and need `antiphon:send`, a write Scope, so Cadence would treat them as writes (D-404): a timeout would say a change may have gone through. Mark both `readOnlyHint: true`, and add Antiphon to the list of every live Tool's class in Cadence's `test/held_write.test.ts`.
