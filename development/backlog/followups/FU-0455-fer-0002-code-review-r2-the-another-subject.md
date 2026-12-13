---
id: FU-455
picked_up_by: "next story touching `edge/workers/fermata/test/storage/` (FER-0003)"
status: "open"
---

FER-0002 code review r2: the "another Subject" case of the raw `last_used` insert test in `edge/workers/fermata/test/storage/security.test.ts` is refused only because `grant-a` already has a last-used row, so removing `AND subject_id = NEW.subject_id` from the `last_used_from_granted` trigger leaves every test green. Rerun that case with a Grant that has a `granted` entry and no last-used row.
