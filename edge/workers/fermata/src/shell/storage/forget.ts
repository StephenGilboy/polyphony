// Forget me's deletes (FER-0010, D-364, D-39): one batch, after the shell
// wrote every listed Grant's end entry. The forgotten Audit entry comes
// first, so a batch D1 refuses deletes nothing. The Subject's Sign-in
// links go by the address its subjects row holds (their requests follow
// by trigger), its sessions by SubjectId, and its last-used rows and
// retired refresh tokens only for Grants with an end entry: a Grant made by
// a sign-in racing the press keeps working and keeps its rows. The
// subjects row goes last. Audit entries stay (D-39, D-245).
import { type D1Database, type D1PreparedStatement, type Stored, once, stored } from "./d1.ts";

/** Deletes a Subject's rows in one batch behind its forgotten entry; answers whether D1 took the batch. */
export function forgetSubject(db: D1Database, subjectId: string, forgotten: D1PreparedStatement): Promise<Stored<null>> {
  return once(async () => {
    await db.batch([
      forgotten,
      db.prepare("DELETE FROM sign_in_links WHERE email = (SELECT email FROM subjects WHERE subject_id = ?1)").bind(subjectId),
      db.prepare("DELETE FROM grants_sessions WHERE subject_id = ?1").bind(subjectId),
      db
        .prepare("DELETE FROM last_used WHERE subject_id = ?1 AND EXISTS (SELECT 1 FROM audit_log e WHERE e.grant_id = last_used.grant_id AND e.event IN ('revoked', 'revoked_by_owner', 'expired'))")
        .bind(subjectId),
      db
        .prepare(
          "DELETE FROM retired_refresh_tokens WHERE grant_id IN (SELECT g.grant_id FROM audit_log g WHERE g.subject_id = ?1 AND g.event = 'granted' AND EXISTS (SELECT 1 FROM audit_log e WHERE e.grant_id = g.grant_id AND e.event IN ('revoked', 'revoked_by_owner', 'expired')))",
        )
        .bind(subjectId),
      db.prepare("DELETE FROM subjects WHERE subject_id = ?1").bind(subjectId),
    ]);
    return stored(null);
  });
}
