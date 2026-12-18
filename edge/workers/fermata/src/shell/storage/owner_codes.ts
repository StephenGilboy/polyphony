// The Owner code store (FER-0007, D-34): guesses reserved under the hourly
// limit, and the replay store. An guess is a row in owner_code_failures,
// written before the code is evaluated by a guarded INSERT whose count and
// insert are one statement, so parallel codes can't all read a count under
// the limit. It stays as a failure unless its code released; then
// commitOwnerCode deletes it in the same batch that moves the used step
// forward (a trigger refuses any other move, aborting the whole batch).
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

const SUBJECT = /^[A-Za-z0-9_-]{43}$/;
const GUESS = /^[0-9a-f]{32}$/;

export interface GuessRequest {
  readonly owner: string;
  readonly guessId: string;
  readonly now: number;
  /** Failed codes made after this time count (Counterpoint's failure_window_start). */
  readonly since: number;
  /** Counterpoint's MAX_FAILED_CODES. */
  readonly max: number;
}

export interface Guess {
  /** Whether this guess was reserved under the limit. */
  readonly reserved: boolean;
  /** The guesses counted in the window, this one included when reserved. */
  readonly count: number;
  /** The Owner's last used step, if any. */
  readonly lastUsed: number | undefined;
}

/** Prunes old guesses, reserves this one under the limit, and reads the count and last used step, in one batch. */
export function reserveOwnerGuess(db: D1Database, a: GuessRequest): Promise<Stored<Guess>> {
  if (!SUBJECT.test(a.owner) || !GUESS.test(a.guessId) || !isTime(a.now) || !isTime(a.since) || !Number.isSafeInteger(a.max) || a.max < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [, made, counted, state] = (await db.batch([
      db.prepare("DELETE FROM owner_code_failures WHERE owner_subject = ?1 AND at <= ?2").bind(a.owner, a.since),
      db
        .prepare("INSERT INTO owner_code_failures (guess_id, owner_subject, at) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM owner_code_failures WHERE owner_subject = ?2 AND at > ?4) < ?5")
        .bind(a.guessId, a.owner, a.now, a.since, a.max),
      db.prepare("SELECT count(*) AS n FROM owner_code_failures WHERE owner_subject = ?1 AND at > ?2").bind(a.owner, a.since),
      db.prepare("SELECT last_used_step AS step FROM owner_totp_state WHERE owner_subject = ?1").bind(a.owner),
    ])) as [unknown, { meta?: { changes?: number } }, { results?: { n?: unknown }[] }, { results?: { step?: unknown }[] }];
    const n = counted.results?.[0]?.n;
    const step = state.results?.[0]?.step;
    if (typeof n !== "number" || (step !== undefined && typeof step !== "number")) return failed("storage_failed");
    return stored(Object.freeze({ reserved: made.meta?.changes === 1, count: n, lastUsed: step }));
  });
}

/** The Owner's last used TOTP step, or null for none: one read (FER-0012 asks it before a confirm, to say "wait" rather than count a code that can't pass). */
export function lastUsedStep(db: D1Database, owner: string): Promise<Stored<number | null>> {
  if (!SUBJECT.test(owner)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db.prepare("SELECT last_used_step AS step FROM owner_totp_state WHERE owner_subject = ?1").bind(owner).first<{ step: unknown }>();
    if (row !== null && typeof row.step !== "number") return failed("storage_failed");
    return stored(row === null ? null : (row.step as number));
  });
}

/**
 * What a released Owner code uses up: a TOTP step (it becomes the last
 * used step), or a backup code by its hash (spent, by this guess, at now).
 */
export type Spend = { readonly step: number } | { readonly backup: string; readonly now: number };

export interface Commit {
  readonly owner: string;
  readonly guessId: string;
  readonly spend: Spend;
}

const HASH = /^[0-9a-f]{64}$/;

/**
 * Uses up what the code released with and drops the guess's reservation in
 * one batch with also (a caller's statements that must hold together with
 * it, such as replacing a Grants session or the backup set). The spend
 * comes first, so a backup code is spent while its set is still live even
 * when also replaces that set. A step must move forward
 * and a backup code must be unspent in a live set: migrations 0006 to 0008
 * abort the whole batch otherwise, so a racing request that lost leaves
 * nothing done. The backup code's UPDATE names only the hash on purpose: a
 * guard in its WHERE would let a lost race change nothing and still run
 * also. Answers false when D1 refused the batch: then nothing in it
 * happened.
 */
export function commitOwnerCode(db: D1Database, c: Commit, also: readonly D1PreparedStatement[] = []): Promise<Stored<boolean>> {
  const spendOk = "step" in c.spend ? isTime(c.spend.step) : HASH.test(c.spend.backup) && isTime(c.spend.now);
  if (!SUBJECT.test(c.owner) || !GUESS.test(c.guessId) || !spendOk) return Promise.resolve(failed("invalid"));
  return once(async () => {
    try {
      await db.batch([spendStatement(db, c.owner, c.guessId, c.spend), ...also, db.prepare("DELETE FROM owner_code_failures WHERE guess_id = ?1 AND owner_subject = ?2").bind(c.guessId, c.owner)]);
    } catch {
      return stored(false);
    }
    return stored(true);
  });
}

function spendStatement(db: D1Database, owner: string, guessId: string, spend: Spend): D1PreparedStatement {
  if ("step" in spend)
    return db
      .prepare("INSERT INTO owner_totp_state (owner_subject, last_used_step) VALUES (?1, ?2) ON CONFLICT (owner_subject) DO UPDATE SET last_used_step = excluded.last_used_step")
      .bind(owner, spend.step);
  return db.prepare("UPDATE owner_backup_codes SET spent_at = ?2, spent_by = ?3 WHERE code_hash = ?1").bind(spend.backup, spend.now, guessId);
}
