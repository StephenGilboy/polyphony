// The Owner code store (FER-0007, D-34): attempts reserved under the hourly
// limit, and the replay store. An attempt is a row in owner_code_failures,
// written before the code is evaluated by a guarded INSERT whose count and
// insert are one statement, so parallel codes can't all read a count under
// the limit. It stays as a failure unless its code released; then
// commitOwnerCode deletes it in the same batch that moves the used step
// forward (a trigger refuses any other move, aborting the whole batch).
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

const SUBJECT = /^[A-Za-z0-9_-]{43}$/;
const ATTEMPT = /^[0-9a-f]{32}$/;

export interface AttemptRequest {
  readonly owner: string;
  readonly attemptId: string;
  readonly now: number;
  /** Failed codes made after this time count (Counterpoint's failure_window_start). */
  readonly since: number;
  /** Counterpoint's MAX_FAILED_CODES. */
  readonly max: number;
}

export interface Attempt {
  /** Whether this attempt was reserved under the limit. */
  readonly reserved: boolean;
  /** The attempts counted in the window, this one included when reserved. */
  readonly count: number;
  /** The Owner's last used step, if any. */
  readonly lastUsed: number | undefined;
}

/** Prunes old attempts, reserves this one under the limit, and reads the count and last used step, in one batch. */
export function reserveOwnerAttempt(db: D1Database, a: AttemptRequest): Promise<Stored<Attempt>> {
  if (!SUBJECT.test(a.owner) || !ATTEMPT.test(a.attemptId) || !isTime(a.now) || !isTime(a.since) || !Number.isSafeInteger(a.max) || a.max < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [, made, counted, state] = (await db.batch([
      db.prepare("DELETE FROM owner_code_failures WHERE owner_subject = ?1 AND at <= ?2").bind(a.owner, a.since),
      db
        .prepare("INSERT INTO owner_code_failures (attempt_id, owner_subject, at) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM owner_code_failures WHERE owner_subject = ?2 AND at > ?4) < ?5")
        .bind(a.attemptId, a.owner, a.now, a.since, a.max),
      db.prepare("SELECT count(*) AS n FROM owner_code_failures WHERE owner_subject = ?1 AND at > ?2").bind(a.owner, a.since),
      db.prepare("SELECT last_used_step AS step FROM owner_totp_state WHERE owner_subject = ?1").bind(a.owner),
    ])) as [unknown, { meta?: { changes?: number } }, { results?: { n?: unknown }[] }, { results?: { step?: unknown }[] }];
    const n = counted.results?.[0]?.n;
    const step = state.results?.[0]?.step;
    if (typeof n !== "number" || (step !== undefined && typeof step !== "number")) return failed("storage_failed");
    return stored(Object.freeze({ reserved: made.meta?.changes === 1, count: n, lastUsed: step }));
  });
}

export interface Commit {
  readonly owner: string;
  readonly step: number;
  readonly attemptId: string;
}

/**
 * Consumes `step` and drops the attempt's reservation in one batch, after
 * `also` (a caller's statements that must hold together with it, such as
 * ending a Pending owner grant). Answers false when D1 refused the batch,
 * a step that doesn't move forward included: then nothing in it happened.
 */
export function commitOwnerCode(db: D1Database, c: Commit, also: readonly D1PreparedStatement[] = []): Promise<Stored<boolean>> {
  if (!SUBJECT.test(c.owner) || !ATTEMPT.test(c.attemptId) || !isTime(c.step)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    try {
      await db.batch([
        ...also,
        db
          .prepare("INSERT INTO owner_totp_state (owner_subject, last_used_step) VALUES (?1, ?2) ON CONFLICT (owner_subject) DO UPDATE SET last_used_step = excluded.last_used_step")
          .bind(c.owner, c.step),
        db.prepare("DELETE FROM owner_code_failures WHERE attempt_id = ?1 AND owner_subject = ?2").bind(c.attemptId, c.owner),
      ]);
    } catch {
      return stored(false);
    }
    return stored(true);
  });
}
