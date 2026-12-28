// The retention run's reads and deletes (FER-0010, D-39, D-364). Every
// delete is keyed: by a cutoff Counterpoint worked out, or by a Subject
// Counterpoint judged due, and at most a batch at a time. Nothing here
// knows a period: the cutoffs come in as times. A delete the Audit log's
// guard refuses (an entry within its year) fails the whole statement.
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

/** How many rows a DELETE ... RETURNING took: its own rows only, not those its triggers took with them. */
function taken(r: { results: unknown[] }): number {
  return r.results.length;
}

function validBatch(batch: number): boolean {
  return Number.isSafeInteger(batch) && batch >= 1;
}

/** Deletes up to batch Sign-in links made at or before cutoff (their requests go with them by trigger); answers how many. */
export function deleteDueSignInLinks(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("DELETE FROM sign_in_links WHERE token_hash IN (SELECT token_hash FROM sign_in_links WHERE created_at <= ?1 ORDER BY created_at, token_hash LIMIT ?2) RETURNING 1 AS one")
      .bind(cutoff, batch)
      .all();
    return stored(taken(r));
  });
}

/** Deletes up to batch Grants sessions started at or before cutoff; answers how many. */
export function deleteDueGrantsSessions(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("DELETE FROM grants_sessions WHERE session_hash IN (SELECT session_hash FROM grants_sessions WHERE created_at <= ?1 ORDER BY created_at, session_hash LIMIT ?2) RETURNING 1 AS one")
      .bind(cutoff, batch)
      .all();
    return stored(taken(r));
  });
}

/** Deletes up to batch Owner sessions started at or before cutoff; answers how many. */
export function deleteDueOwnerSessions(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("DELETE FROM owner_sessions WHERE session_hash IN (SELECT session_hash FROM owner_sessions WHERE created_at <= ?1 ORDER BY created_at, session_hash LIMIT ?2) RETURNING 1 AS one")
      .bind(cutoff, batch)
      .all();
    return stored(taken(r));
  });
}

/** Deletes up to batch Owner confirmations opened at or before cutoff, however their session stands. */
export function deleteDueOwnerConfirmations(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("DELETE FROM owner_confirmations WHERE reference_hash IN (SELECT reference_hash FROM owner_confirmations WHERE opened_at <= ?1 ORDER BY opened_at, reference_hash LIMIT ?2) RETURNING 1 AS one")
      .bind(cutoff, batch)
      .all();
    return stored(taken(r));
  });
}

/** Deletes Held owner requests asked at or before cutoff, ended or not, at most batch of them (FER-0019). */
export function deleteDueOwnerHeldRequests(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("DELETE FROM owner_held_requests WHERE request_id IN (SELECT request_id FROM owner_held_requests WHERE created_at <= ?1 ORDER BY created_at, request_id LIMIT ?2) RETURNING 1 AS one")
      .bind(cutoff, batch)
      .all();
    return stored(taken(r));
  });
}

/** Deletes up to batch Pending owner grants that ended at or before cutoff, with their marks, in one batch; a live hold is never touched. Answers how many holds. */
export function deleteDuePendingOwnerGrants(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [, holds] = (await db.batch([
      db
        .prepare("DELETE FROM pending_owner_grant_marks WHERE cookie_hash IN (SELECT cookie_hash FROM pending_owner_grants WHERE ended_at IS NOT NULL AND ended_at <= ?1 ORDER BY ended_at, cookie_hash LIMIT ?2)")
        .bind(cutoff, batch),
      db
        .prepare("DELETE FROM pending_owner_grants WHERE cookie_hash IN (SELECT cookie_hash FROM pending_owner_grants WHERE ended_at IS NOT NULL AND ended_at <= ?1 ORDER BY ended_at, cookie_hash LIMIT ?2) RETURNING 1 AS one")
        .bind(cutoff, batch),
    ])) as [unknown, { results: unknown[] }];
    return stored(taken(holds));
  });
}

/**
 * Deletes up to batch retired refresh tokens whose Grant is over: it has an end entry at or before endedCutoff, or was
 * granted at or before lapsedCutoff (so it lapsed long enough ago), or has no granted entry left and was retired at or
 * before lapsedCutoff. A live Grant's retired tokens stay: they are how reuse is caught (D-357). Answers how many.
 */
export function deleteDueRetiredRefreshTokens(db: D1Database, endedCutoff: number, lapsedCutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(endedCutoff) || !isTime(lapsedCutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare(
        "DELETE FROM retired_refresh_tokens WHERE token_hash IN (SELECT r.token_hash FROM retired_refresh_tokens r WHERE EXISTS (SELECT 1 FROM audit_log e WHERE e.grant_id = r.grant_id AND e.event IN ('revoked', 'revoked_by_owner', 'expired') AND e.at <= ?1) OR EXISTS (SELECT 1 FROM audit_log g WHERE g.grant_id = r.grant_id AND g.event = 'granted' AND g.at <= ?2) OR (r.retired_at <= ?2 AND NOT EXISTS (SELECT 1 FROM audit_log g WHERE g.grant_id = r.grant_id AND g.event = 'granted')) LIMIT ?3) RETURNING 1 AS one",
      )
      .bind(endedCutoff, lapsedCutoff, batch)
      .all();
    return stored(taken(r));
  });
}

/** Deletes up to batch Audit entries written at or before cutoff, oldest first; answers how many. */
export function deleteDueAuditEntries(db: D1Database, cutoff: number, batch: number): Promise<Stored<number>> {
  if (!isTime(cutoff) || !validBatch(batch)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db.prepare("DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE at <= ?1 ORDER BY id LIMIT ?2) RETURNING 1 AS one").bind(cutoff, batch).all();
    return stored(taken(r));
  });
}

export type SubjectCandidate = { readonly subjectId: string; readonly createdAt: number };

/**
 * Up to limit Subjects the run should judge, oldest first, after after
 * (the last one a previous page judged; null for the first page): made at
 * or before the candidate cutoff, not the configured Owner, and with no
 * Grant granted after liveGrantCutoff that has no end entry at or before
 * the candidate cutoff. Exactly the Subjects subject_forgettable would
 * forget (a property test pins it); Counterpoint still judges each one.
 */
export function subjectCandidates(
  db: D1Database,
  q: { readonly candidateCutoff: number; readonly liveGrantCutoff: number; readonly owner: string; readonly after: SubjectCandidate | null; readonly limit: number },
): Promise<Stored<readonly SubjectCandidate[]>> {
  if (!isTime(q.candidateCutoff) || !isTime(q.liveGrantCutoff) || !validBatch(q.limit) || (q.after !== null && !isTime(q.after.createdAt))) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const { results } = await db
      .prepare(
        "SELECT s.subject_id, s.created_at FROM subjects s WHERE s.created_at <= ?1 AND s.subject_id <> ?4 AND (?5 IS NULL OR s.created_at > ?5 OR (s.created_at = ?5 AND s.subject_id > ?6)) AND NOT EXISTS (SELECT 1 FROM audit_log g WHERE g.subject_id = s.subject_id AND g.event = 'granted' AND g.at > ?2 AND NOT EXISTS (SELECT 1 FROM audit_log e WHERE e.grant_id = g.grant_id AND e.event IN ('revoked', 'revoked_by_owner', 'expired') AND e.at <= ?1)) ORDER BY s.created_at, s.subject_id LIMIT ?3",
      )
      .bind(q.candidateCutoff, q.liveGrantCutoff, q.limit, q.owner, q.after?.createdAt ?? null, q.after?.subjectId ?? null)
      .all<{ subject_id?: unknown; created_at?: unknown }>();
    const out: SubjectCandidate[] = [];
    for (const r of results) {
      if (typeof r.subject_id !== "string" || typeof r.created_at !== "number") return failed("storage_failed");
      out.push(Object.freeze({ subjectId: r.subject_id, createdAt: r.created_at }));
    }
    return stored(Object.freeze(out));
  });
}

/** The most Grants read for one Subject; a Subject with more is kept this run. */
export const SUBJECT_GRANTS_MAX = 1000;

export type GrantTimesRow = { readonly grantedAt: number; readonly endedAt: number | null };

/** A Subject's Grants as its Audit entries show them: each granted time and its end entry's time (null for none). Null for more than SUBJECT_GRANTS_MAX. */
export function subjectGrantTimes(db: D1Database, subjectId: string): Promise<Stored<readonly GrantTimesRow[] | null>> {
  return once(async () => {
    const { results } = await db
      .prepare(
        "SELECT g.at AS granted_at, (SELECT MIN(e.at) FROM audit_log e WHERE e.grant_id = g.grant_id AND e.event IN ('revoked', 'revoked_by_owner', 'expired')) AS ended_at FROM audit_log g WHERE g.subject_id = ?1 AND g.event = 'granted' ORDER BY g.id LIMIT ?2",
      )
      .bind(subjectId, SUBJECT_GRANTS_MAX + 1)
      .all<{ granted_at?: unknown; ended_at?: unknown }>();
    if (results.length > SUBJECT_GRANTS_MAX) return stored(null);
    const out: GrantTimesRow[] = [];
    for (const r of results) {
      if (typeof r.granted_at !== "number" || (r.ended_at !== null && typeof r.ended_at !== "number")) return failed("storage_failed");
      out.push(Object.freeze({ grantedAt: r.granted_at, endedAt: r.ended_at }));
    }
    return stored(Object.freeze(out));
  });
}

/**
 * Deletes a Subject judged due: its last-used rows, then its subjects row (the email), in one batch. Each statement
 * holds only while the Subject has no granted entry after candidateCutoff and no Sign-in link for its address exists,
 * so a sign-in racing the run keeps everything: the authorize step reads the Subject's row before its granted entry
 * exists, and its link outlives both. Its Sign-in links and Grants sessions go by their own 24 hours, so a Subject held
 * by a link goes a day later at most. Answers whether the Subject went.
 */
export function deleteDueSubject(db: D1Database, subjectId: string, candidateCutoff: number): Promise<Stored<boolean>> {
  if (!isTime(candidateCutoff)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [, gone] = (await db.batch([
      db
        .prepare(
          "DELETE FROM last_used WHERE subject_id = ?1 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE subject_id = ?1 AND event = 'granted' AND at > ?2) AND NOT EXISTS (SELECT 1 FROM sign_in_links l, subjects s WHERE s.subject_id = ?1 AND l.email = s.email)",
        )
        .bind(subjectId, candidateCutoff),
      db
        .prepare(
          "DELETE FROM subjects WHERE subject_id = ?1 AND created_at <= ?2 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE subject_id = ?1 AND event = 'granted' AND at > ?2) AND NOT EXISTS (SELECT 1 FROM sign_in_links l WHERE l.email = subjects.email) RETURNING 1 AS one",
        )
        .bind(subjectId, candidateCutoff),
    ])) as [unknown, { results: unknown[] }];
    return stored(taken(gone) > 0);
  });
}
