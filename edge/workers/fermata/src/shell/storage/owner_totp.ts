// The Owner's Authenticator enrolments (FER-0012, D-374; migration 0013).
// PR 1 reads the Live one; the Grants page (PR 2b) starts a Pending one in
// the Owner code's own batch and confirms it in another, replacing the
// Live one there. Nothing here decides: expiry and which secret checks
// codes are Counterpoint's.
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

const SUBJECT = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const SEALED = /^[A-Za-z0-9_-]{48}$/;
const IV = /^[A-Za-z0-9_-]{16}$/;

/** The Owner's Live enrolment as stored: still sealed. */
export interface LiveEnrolment {
  readonly enrolmentId: string;
  readonly sealed: string;
  readonly iv: string;
  readonly replacesFp: string;
  /** When it was confirmed (Unix seconds): the Grants page says so. */
  readonly confirmedAt: number;
}

/** The Owner's Live enrolment (confirmed, not replaced), or null for none: one indexed read. */
export function readLiveEnrolment(db: D1Database, owner: string): Promise<Stored<LiveEnrolment | null>> {
  if (!SUBJECT.test(owner)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("SELECT enrolment_id AS id, sealed, iv, replaces_fp AS fp, confirmed_at AS at FROM owner_totp_enrolments WHERE owner_subject = ?1 AND confirmed_at IS NOT NULL AND replaced_at IS NULL")
      .bind(owner)
      .first<{ id: string; sealed: string; iv: string; fp: string; at: number }>();
    return stored(row === null ? null : Object.freeze({ enrolmentId: row.id, sealed: row.sealed, iv: row.iv, replacesFp: row.fp, confirmedAt: row.at }));
  });
}

/** A Pending enrolment as the confirm route reads it. */
export interface PendingEnrolment {
  readonly enrolmentId: string;
  readonly sealed: string;
  readonly iv: string;
  readonly beganWith: "totp" | "backup";
  /** The fingerprint of the deploy secret in force when it started. */
  readonly replacesFp: string;
  readonly createdAt: number;
}

export interface NewEnrolment {
  readonly enrolmentId: string;
  readonly owner: string;
  /** The keyed hash of the Grants session that started it. */
  readonly sessionRef: string;
  readonly beganWith: "totp" | "backup";
  readonly sealed: string;
  readonly iv: string;
  readonly replacesFp: string;
  readonly now: number;
}

/** The statement that starts a Pending enrolment, for the Owner code's commit batch; null when an input isn't one migration 0013 would take. */
export function insertPendingEnrolment(db: D1Database, e: NewEnrolment): D1PreparedStatement | null {
  if (!ID.test(e.enrolmentId) || !SUBJECT.test(e.owner) || !HEX64.test(e.sessionRef) || !SEALED.test(e.sealed) || !IV.test(e.iv) || !HEX64.test(e.replacesFp) || !isTime(e.now)) return null;
  if (e.beganWith !== "totp" && e.beganWith !== "backup") return null;
  return db
    .prepare("INSERT INTO owner_totp_enrolments (enrolment_id, owner_subject, session_ref, began_with, sealed, iv, replaces_fp, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(e.enrolmentId, e.owner, e.sessionRef, e.beganWith, e.sealed, e.iv, e.replacesFp, e.now);
}

/**
 * The newest unconfirmed enrolment this Grants session started, or null:
 * a newer start supersedes an older one, and nothing from the form names
 * a row. Whether it has expired is the caller's (Counterpoint's) call.
 */
export function readPendingEnrolment(db: D1Database, owner: string, sessionRef: string): Promise<Stored<PendingEnrolment | null>> {
  if (!SUBJECT.test(owner) || !HEX64.test(sessionRef)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare(
        "SELECT enrolment_id AS id, sealed, iv, began_with AS began, replaces_fp AS fp, created_at AS at FROM owner_totp_enrolments WHERE owner_subject = ?1 AND session_ref = ?2 AND confirmed_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .bind(owner, sessionRef)
      .first<{ id: string; sealed: string; iv: string; began: string; fp: string; at: number }>();
    if (row === null) return stored(null);
    if (row.began !== "totp" && row.began !== "backup") return failed("storage_failed");
    return stored(Object.freeze({ enrolmentId: row.id, sealed: row.sealed, iv: row.iv, beganWith: row.began, replacesFp: row.fp, createdAt: row.at }));
  });
}

/**
 * The statements that make a Pending enrolment Live, for the confirm code's
 * commit batch: the Live one is replaced first (one Live row per Owner, by
 * the partial unique index), then this one is confirmed. A row confirmed
 * already gets -1, which migration 0013 refuses, so a racing confirm rolls
 * the whole batch back rather than leaving the Owner with no Live row.
 */
export function confirmEnrolment(db: D1Database, r: { readonly owner: string; readonly enrolmentId: string; readonly now: number }): readonly D1PreparedStatement[] | null {
  if (!SUBJECT.test(r.owner) || !ID.test(r.enrolmentId) || !isTime(r.now)) return null;
  return [
    db
      .prepare("UPDATE owner_totp_enrolments SET replaced_at = max(confirmed_at, ?3) WHERE owner_subject = ?1 AND confirmed_at IS NOT NULL AND replaced_at IS NULL AND enrolment_id <> ?2")
      .bind(r.owner, r.enrolmentId, r.now),
    db
      .prepare("UPDATE owner_totp_enrolments SET confirmed_at = CASE WHEN confirmed_at IS NULL THEN max(created_at, ?3) ELSE -1 END WHERE enrolment_id = ?2 AND owner_subject = ?1")
      .bind(r.owner, r.enrolmentId, r.now),
  ];
}
