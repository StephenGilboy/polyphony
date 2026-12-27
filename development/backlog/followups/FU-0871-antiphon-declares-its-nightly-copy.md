---
id: FU-871
picked_up_by: "ANT-0008"
status: "open"
release: ANT-0009
---

OPS-0005: Antiphon has a D1 and no backup declaration, because it is held from every deploy (`development/scripts/deploy/held.json`). Before it goes live, give it `edge/workers/motif-antiphon/src/shell/backup.ts` and take it out of the exceptions in `edge/packages/backup/test/declarations.test.ts`. Its tables hold sender keys, so each one is either left out or comes with its forget step (D-396), and some have foreign keys, so the restore must defer them.

ANT-0007's plan (2026-12-23): copy only `vocabulary_versions` and `vocabulary_forms`, the Owner's own words, and leave out every table that holds a sender's data, so no copy outlives a deletion. The cost is that Messages and Marks are gone if the whole database is lost and Cloudflare's 7-day undelete is missed. Copying them later would first need D-396 amended, spam in a table of its own, the purge run after a restore, and the privacy page's words changed.

OPS-0005 PR 6c (2026-12-27): the restore loads a database in batches, so it refuses a copy that has rows in any table with a foreign key, instead of deferring them: every deploy would stop after a loss. A copied Antiphon table must have none, or the load needs a change first.
