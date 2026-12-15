---
id: FU-451
picked_up_by: "FER-0010 PR 4 (done: the run keeps Audit entries under the year guard; Forget me deletes no Audit entry; a deleted link's hash consumes nothing, test/oauth/retention_link.test.ts)"
status: "done"
---

FER-0002 (D-245, D-39): Fermata's Audit log refuses deleting an entry younger than one year by D1's clock. FER-0010's retention rule (Counterpoint) must never be shorter than that year, and Forget me deletes `subjects`, `last_used` and `sign_in_links` rows only, keeping Audit entries with the SubjectId alone. Storage refuses an insert onto a stored Sign-in link hash, but a `DELETE` of a used link followed by a re-insert of its hash (one batch) gives a fresh unused link: retention and Forget me delete only links already past their life (or every link of the forgotten email) and never re-insert, and FER-0010 tests that a deleted link's hash, consumed again, gets null (D-245's residual).
