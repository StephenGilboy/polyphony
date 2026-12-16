---
id: FU-726
picked_up_by: "FER-0010 PR 2 (done: the run deletes retired refresh tokens of ended or lapsed Grants; a live Grant's stay, tested)"
status: "done"
---

FU-725 (D-357): `retired_refresh_tokens` rows are only ever inserted. A row is useless once its Grant has ended or passed its expiry plus the record grace. Delete them then, in FER-0010's retention job (its scheduled run), with a test that a live Grant's rows stay. Hashes only, so no personal data waits meanwhile; one row per refresh.
