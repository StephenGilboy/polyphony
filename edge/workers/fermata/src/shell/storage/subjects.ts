// Subjects (FER-0002): one row per SubjectId with its normalised email
// (D-11). Recording again reuses the row; a SubjectId already stored with
// another email is refused, never overwritten.
import type { Subject } from "../../domain/subject/subject.ts";
import { type D1Database, type Stored, failed, once, stored } from "./d1.ts";

/** Records a Subject the first time and answers the stored one; refuses a clash with what is stored. */
export function recordSubject(db: D1Database, subject: Subject): Promise<Stored<Subject>> {
  return once(async () => {
    const [, read] = (await db.batch([
      db.prepare("INSERT INTO subjects (subject_id, email, created_at) VALUES (?1, ?2, unixepoch()) ON CONFLICT(subject_id) DO NOTHING").bind(subject.subjectId, subject.email),
      db.prepare("SELECT email FROM subjects WHERE subject_id = ?1 LIMIT 1").bind(subject.subjectId),
    ])) as [unknown, { results: { email: string }[] }];
    const row = read.results[0];
    if (row === undefined || row.email !== subject.email) return failed("subject_mismatch");
    return stored(Object.freeze({ subjectId: subject.subjectId, email: row.email }));
  });
}
