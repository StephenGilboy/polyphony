---
id: FU-864
picked_up_by: "FUG-0015"
status: "open"
release: FUG-0015
---

OPS-0005: Fugue's nightly copy leaves out the readers' rows (`responses`, `reactions`, `votes`, `muted_senders`), because Fugue can't forget a sender yet (FUG-0009). Before Responses open in production, move them from `leftOut` to `tables` in `edge/workers/motif-fugue/src/shell/backup.ts`, with the step that forgets a sender again after a restore, and add them to the list of tables that can be forgotten in `edge/packages/backup/test/declarations.test.ts`.
