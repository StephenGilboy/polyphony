---
id: FU-871
picked_up_by: "ANT-0008"
status: "open"
release: ANT-0008
---

OPS-0005: Antiphon has a D1 and no backup declaration, because it is held from every deploy (`development/scripts/deploy/held.json`). Before it goes live, give it `edge/workers/motif-antiphon/src/shell/backup.ts` and take it out of the exceptions in `edge/packages/backup/test/declarations.test.ts`. Its tables hold sender keys, so each one is either left out or comes with its forget step (D-396), and some have foreign keys, so the restore must defer them.
