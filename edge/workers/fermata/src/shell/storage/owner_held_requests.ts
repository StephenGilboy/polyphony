// A Held owner request's storage (FER-0019, D-441). A row holds only its
// inbox code's keyed hash. Whether an inbox code may be tried, and what it
// does, is Counterpoint's rule; the guarded statements here and migration
// 0017 hold the same against two requests at once. No other code makes an
// Owner proof: finishHeldRequest goes in the batch that does.
import { type HeldRequestRow, type LockdownRead, type OwnerProof, type RequestBegan, ownerProof, requestBegan } from "@polyphony/counterpoint";
import { isSubjectId } from "../../domain/subject/subject.ts";
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

const HASH = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{32}$/;

/** Which request: its id, and the hash of the Grants session that asks. One made in another session is not found. */
export interface HeldRequestKey {
  readonly id: string;
  readonly sessionHash: string;
}

export interface NewHeldRequest extends HeldRequestKey {
  readonly codeHash: string;
  readonly owner: string;
  readonly purpose: OwnerProof;
  /** Which kind of step began it: an authenticator code or a backup code today. */
  readonly beganWith: RequestBegan;
  /** The fingerprint of the deploy secret in force. */
  readonly fingerprint: string;
  readonly now: number;
}

/** The session's open request: its row for Counterpoint, with Lockdown's rows as the same query read them. */
export interface OpenHeldRequest {
  readonly id: string;
  readonly purpose: OwnerProof;
  readonly beganWith: RequestBegan;
  readonly mails: number;
  readonly row: HeldRequestRow;
  readonly lockdown: LockdownRead;
}

const keyOk = (k: HeldRequestKey) => ID.test(k.id) && HASH.test(k.sessionHash);

/**
 * The statements that make one, for commitOwnerCode's batch: the session's
 * earlier one ends, and the newest Lockdown press is read by the insert
 * itself. Without a verified Grants session of the Owner's the table refuses,
 * and the whole batch with it, so no code is spent. Null for a malformed
 * value, or a purpose or a kind of step Counterpoint doesn't list.
 */
export function holdRequest(db: D1Database, r: NewHeldRequest): readonly D1PreparedStatement[] | null {
  if (!keyOk(r) || !HASH.test(r.codeHash) || !HASH.test(r.fingerprint) || !isSubjectId(r.owner) || !isTime(r.now)) return null;
  if (!ownerProof(r.purpose).ok || !requestBegan(r.beganWith).ok) return null;
  return [
    db.prepare("UPDATE owner_held_requests SET used_at = ?2 WHERE session_hash = ?1 AND used_at IS NULL").bind(r.sessionHash, r.now),
    db
      .prepare(
        "INSERT INTO owner_held_requests (request_id, code_hash, owner_subject, session_hash, purpose, began_with, replaces_fp, lockdown_mark, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, coalesce((SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1), 0), ?8)",
      )
      .bind(r.id, r.codeHash, r.owner, r.sessionHash, r.purpose, r.beganWith, r.fingerprint, r.now),
  ];
}

/** This session's open request, or null for none. A row whose purpose or kind of step Counterpoint doesn't list is refused. */
export function readHeldRequest(db: D1Database, sessionHash: string): Promise<Stored<OpenHeldRequest | null>> {
  if (!HASH.test(sessionHash)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare(
        "SELECT request_id, purpose, began_with, replaces_fp, lockdown_mark, created_at, mails, tries, (SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1) AS newest, (SELECT at FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS since, (SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1) AS mark FROM owner_held_requests WHERE session_hash = ?1 AND used_at IS NULL",
      )
      .bind(sessionHash)
      .first<{ request_id: string; purpose: string; began_with: string; replaces_fp: string; lockdown_mark: number; created_at: number; mails: number; tries: number; newest: string | null; since: number | null; mark: number | null }>();
    if (r === null) return stored(null);
    const [purpose, beganWith] = [ownerProof(r.purpose), requestBegan(r.began_with)];
    if (!purpose.ok || !beganWith.ok) return failed("invalid");
    return stored(
      Object.freeze({
        id: r.request_id,
        purpose: purpose.value,
        beganWith: beganWith.value,
        mails: r.mails,
        row: Object.freeze({ createdAt: r.created_at, used: false, tries: r.tries, mark: r.lockdown_mark, fingerprint: r.replaces_fp }),
        lockdown: Object.freeze({ newest: r.newest as LockdownRead["newest"], since: r.since, mark: r.mark }),
      }),
    );
  });
}

/**
 * Counts one try, before anything is compared: the count with this one in it
 * and the hash of the newest code, or null when the request is over or max
 * (Counterpoint's MAX_INBOX_TRIES) is reached. One statement, so tries at the
 * same moment can't pass the limit.
 */
export function countInboxTry(db: D1Database, k: HeldRequestKey, max: number): Promise<Stored<{ readonly tries: number; readonly codeHash: string } | null>> {
  if (!keyOk(k) || !Number.isSafeInteger(max) || max < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("UPDATE owner_held_requests SET tries = tries + 1 WHERE request_id = ?1 AND session_hash = ?2 AND used_at IS NULL AND tries < ?3 RETURNING tries, code_hash")
      .bind(k.id, k.sessionHash, max)
      .first<{ tries: number; code_hash: string }>();
    return stored(r === null ? null : Object.freeze({ tries: r.tries, codeHash: r.code_hash }));
  });
}

/**
 * Another mail for the open request, before it goes: its count rises and its
 * code's hash is the new one, so only the newest mail's code works. False when
 * the request is over or has had max mails (Counterpoint's MAX_INBOX_MAILS).
 * One statement, so presses at the same moment can't pass the limit. Its time
 * and its tries stay as they are.
 */
export function countInboxMail(db: D1Database, k: HeldRequestKey, codeHash: string, max: number): Promise<Stored<boolean>> {
  if (!keyOk(k) || !HASH.test(codeHash) || !Number.isSafeInteger(max) || max < 1) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("UPDATE owner_held_requests SET mails = mails + 1, code_hash = ?3 WHERE request_id = ?1 AND session_hash = ?2 AND used_at IS NULL AND mails < ?4 RETURNING mails")
      .bind(k.id, k.sessionHash, codeHash, max)
      .first();
    return stored(r !== null);
  });
}

export interface FinishedRequest extends HeldRequestKey {
  /** The hash countInboxTry answered and the typed code matched. */
  readonly codeHash: string;
  /** The enrolment the same batch makes, or null for backup codes. */
  readonly enrolmentId: string | null;
  readonly now: number;
}

/**
 * The statements that use a request up, for the batch that makes its thing.
 * The batch fails, so nothing is made, when the request has ended (the table
 * refuses to change it) or, by an Audit entry whose Subject is then NULL,
 * when it isn't there, a newer code was mailed, its Grants session is no
 * longer the Owner's verified one, or Lockdown was pressed since. The
 * Owner's other open requests end with it, in every session. Null for a
 * malformed value.
 */
export function finishHeldRequest(db: D1Database, f: FinishedRequest): readonly D1PreparedStatement[] | null {
  if (!keyOk(f) || !HASH.test(f.codeHash) || !isTime(f.now) || (f.enrolmentId !== null && !ID.test(f.enrolmentId))) return null;
  return [
    db.prepare("UPDATE owner_held_requests SET used_at = ?3, enrolment_id = ?4 WHERE request_id = ?1 AND session_hash = ?2").bind(f.id, f.sessionHash, f.now, f.enrolmentId),
    db
      .prepare(
        "INSERT INTO audit_log (event, subject_id) VALUES ('owner_inbox_code_used', (SELECT h.owner_subject FROM owner_held_requests h JOIN grants_sessions g ON g.session_hash = h.session_hash AND g.subject_id = h.owner_subject AND g.owner_verified = 1 WHERE h.request_id = ?1 AND h.session_hash = ?2 AND h.code_hash = ?3 AND h.lockdown_mark = coalesce((SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1), 0)))",
      )
      .bind(f.id, f.sessionHash, f.codeHash),
    db.prepare("UPDATE owner_held_requests SET used_at = ?2 WHERE owner_subject = (SELECT owner_subject FROM owner_held_requests WHERE request_id = ?1) AND used_at IS NULL").bind(f.id, f.now),
  ];
}

/** Runs finishHeldRequest's statements and what they make in one batch: false when the database refused it, and then nothing in it happened. */
export async function commitHeldRequest(db: D1Database, statements: readonly D1PreparedStatement[]): Promise<Stored<boolean>> {
  if (statements.length === 0) return failed("invalid");
  try {
    await db.batch([...statements]);
  } catch {
    return stored(false);
  }
  return stored(true);
}

/** Ends one that made nothing: its tries are used up, or the Owner cancelled it. False when it was over already or isn't there, which is not an error. */
export function endHeldRequest(db: D1Database, k: HeldRequestKey, now: number): Promise<Stored<boolean>> {
  if (!keyOk(k) || !isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db.prepare("UPDATE owner_held_requests SET used_at = ?3 WHERE request_id = ?1 AND session_hash = ?2 AND used_at IS NULL RETURNING request_id").bind(k.id, k.sessionHash, now).first();
    return stored(r !== null);
  });
}

/** Whether a used-up request made this enrolment and Lockdown wasn't pressed since the request began: without both, confirming it is refused. */
export function enrolmentRequestStands(db: D1Database, enrolmentId: string): Promise<Stored<boolean>> {
  if (!ID.test(enrolmentId)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("SELECT 1 AS n FROM owner_held_requests h WHERE h.enrolment_id = ?1 AND h.lockdown_mark = coalesce((SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1), 0)")
      .bind(enrolmentId)
      .first();
    return stored(r !== null);
  });
}

/**
 * owner_totp_enrolled for the confirm's own batch, under the same condition:
 * without such a request its Subject is NULL, which the Audit log refuses, and
 * the batch fails with it. So a press between the read and the commit still
 * stops the setup.
 */
export function enrolledByRequest(db: D1Database, enrolmentId: string): D1PreparedStatement | null {
  if (!ID.test(enrolmentId)) return null;
  return db
    .prepare(
      "INSERT INTO audit_log (event, subject_id) VALUES ('owner_totp_enrolled', (SELECT h.owner_subject FROM owner_held_requests h WHERE h.enrolment_id = ?1 AND h.lockdown_mark = coalesce((SELECT id FROM lockdown_events WHERE state = 'on' ORDER BY id DESC LIMIT 1), 0)))",
    )
    .bind(enrolmentId);
}
