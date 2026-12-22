---
id: FU-363
picked_up_by: "OPS-0005"
status: "done"
---

FUG-0003: Fugue's FTS table (`search`) is rebuilt from R2 and the `notes` table, never restored; D1 exports of FTS5 tables can't be imported, so backups needn't include it.

Answered by OPS-0005 (PR 1): the copy reads rows through the D1 binding, not D1's export, so a full-text table copies as its rows and SQLite makes its shadow tables again. Search works on a restored database with no rebuild, and a test holds that. The comment in Fugue's first migration still says otherwise; that file is pinned by hash.
