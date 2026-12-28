// The Owner session's storage (FER-0013, D-426). A row holds only its id's
// keyed hash; whether it still works is Counterpoint's rule, asked with the
// row and Lockdown as one query read them.
import type { LockdownRead, OwnerSessionRow } from "@polyphony/counterpoint";
import { isSubjectId } from "../../domain/subject/subject.ts";
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

const HASH = /^[0-9a-f]{64}$/;

export interface NewOwnerSession {
  readonly hash: string;
  /** The verified Grants row the same batch makes: with no such row for the Owner, the insert fails and the whole batch with it. */
  readonly grantsHash: string;
  readonly owner: string;
  readonly now: number;
  /** The Lockdown mark read before the code was checked. */
  readonly mark: number;
  /** The Owner session this browser already had, ended by the same batch. */
  readonly replaces: string | null;
}

/** The statements that start a session, for commitOwnerCode's batch, after the ones that replace the Grants session. Null for a malformed value. */
export function startOwnerSession(db: D1Database, s: NewOwnerSession): readonly D1PreparedStatement[] | null {
  if (!HASH.test(s.hash) || !HASH.test(s.grantsHash) || !isSubjectId(s.owner) || !isTime(s.now) || !isTime(s.mark) || (s.replaces !== null && !HASH.test(s.replaces))) return null;
  return [
    // A value, not a SELECT's row: a missing Grants row gives NULL, which the table refuses, where an INSERT ... SELECT would quietly add nothing.
    db
      .prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, (SELECT subject_id FROM grants_sessions WHERE session_hash = ?2 AND subject_id = ?3 AND owner_verified = 1), ?4, ?5, ?4)")
      .bind(s.hash, s.grantsHash, s.owner, s.now, s.mark),
    ...(s.replaces === null ? [] : [db.prepare("DELETE FROM owner_sessions WHERE session_hash = ?1").bind(s.replaces)]),
  ];
}

export type OwnerSessionRead = { readonly subjectId: string; readonly row: OwnerSessionRow; readonly lockdown: LockdownRead };

/** The session with this hash and Lockdown's rows, in one query; null for none. */
export function readOwnerSession(db: D1Database, hash: string): Promise<Stored<OwnerSessionRead | null>> {
  return once(async () => {
    const r = await db
      .prepare(
        "SELECT subject_id, created_at, last_seen, lockdown_mark, (SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1) AS newest, (SELECT at FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS since, (SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS mark FROM owner_sessions WHERE session_hash = ?1",
      )
      .bind(hash)
      .first<{ subject_id: string; created_at: number; last_seen: number; lockdown_mark: number; newest: string | null; since: number | null; mark: number | null }>();
    if (r === null) return stored(null);
    return stored(
      Object.freeze({
        subjectId: r.subject_id,
        row: Object.freeze({ createdAt: r.created_at, lastSeen: r.last_seen, mark: r.lockdown_mark }),
        lockdown: Object.freeze({ newest: r.newest as LockdownRead["newest"], since: r.since, mark: r.mark }),
      }),
    );
  });
}

/** Notes a use at now. One that a later use overtook changes nothing. */
export function ownerSessionSeen(db: D1Database, hash: string, now: number): Promise<Stored<null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("UPDATE owner_sessions SET last_seen = ?2 WHERE session_hash = ?1 AND last_seen < ?2").bind(hash, now).run();
    return stored(null);
  });
}

/**
 * Ends every Owner session of owner's except the one under keep, or all of
 * them for null (FER-0013, D-426): for re-enrolment's confirm batch, beside
 * endOtherGrantsSessions. Null for a malformed Subject or hash.
 */
export function endOtherOwnerSessions(db: D1Database, owner: string, keep: string | null): D1PreparedStatement | null {
  if (!isSubjectId(owner) || (keep !== null && !HASH.test(keep))) return null;
  return db.prepare("DELETE FROM owner_sessions WHERE subject_id = ?1 AND (?2 IS NULL OR session_hash <> ?2)").bind(owner, keep);
}

/** Sign-out: ends this browser's Grants session and Owner session together or not at all. One that isn't there is not an error. */
export function endBrowserSessions(db: D1Database, s: { readonly grants: string | null; readonly owner: string | null }): Promise<Stored<null>> {
  const statements = [
    ...(s.grants === null ? [] : [db.prepare("DELETE FROM grants_sessions WHERE session_hash = ?1").bind(s.grants)]),
    ...(s.owner === null ? [] : [db.prepare("DELETE FROM owner_sessions WHERE session_hash = ?1").bind(s.owner)]),
  ];
  if (statements.length === 0) return Promise.resolve(stored(null));
  return once(async () => {
    await db.batch(statements);
    return stored(null);
  });
}
