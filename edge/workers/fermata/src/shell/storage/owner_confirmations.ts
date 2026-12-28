// A Confirmation's storage (FER-0013, D-426). A row holds only its
// reference's keyed hash and belongs to one Owner session. What a step does
// is Counterpoint's rule; migration 0016 holds the same order against two
// requests at once, and ends a Confirmation when its session ends.
import type { ConfirmationRow } from "@polyphony/counterpoint";
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

const HASH = /^[0-9a-f]{64}$/;

/** Which Confirmation: its reference's hash, and the hash of the session that asks. One opened in another session is not found. */
export interface ConfirmationKey {
  readonly hash: string;
  readonly sessionHash: string;
}

export interface NewConfirmation extends ConfirmationKey {
  readonly kind: string;
  /** The SHA-256 of exactly what, as 64 lower-case hex characters. */
  readonly digest: string;
  /** The kind's counts as JSON text. */
  readonly counts: string;
  readonly now: number;
}

export type StoredConfirmation = { readonly row: ConfirmationRow; readonly digest: string; readonly counts: string };

const keyOk = (k: ConfirmationKey) => HASH.test(k.hash) && HASH.test(k.sessionHash);

/** Opens one, and ends the session's earlier one of that kind, whatever became of it. A session that has gone meanwhile is storage_failed. */
export function openConfirmation(db: D1Database, c: NewConfirmation): Promise<Stored<null>> {
  if (!keyOk(c) || !isTime(c.now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.batch([
      db.prepare("DELETE FROM owner_confirmations WHERE session_hash = ?1 AND kind = ?2").bind(c.sessionHash, c.kind),
      db.prepare("INSERT INTO owner_confirmations (reference_hash, session_hash, kind, digest, counts, opened_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(c.hash, c.sessionHash, c.kind, c.digest, c.counts, c.now),
    ]);
    return stored(null);
  });
}

/** This session's Confirmation, or null for none. */
export function readConfirmation(db: D1Database, k: ConfirmationKey): Promise<Stored<StoredConfirmation | null>> {
  if (!keyOk(k)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("SELECT kind, digest, counts, opened_at, confirmed_at, used_at FROM owner_confirmations WHERE reference_hash = ?1 AND session_hash = ?2")
      .bind(k.hash, k.sessionHash)
      .first<{ kind: string; digest: string; counts: string; opened_at: number; confirmed_at: number | null; used_at: number | null }>();
    if (r === null) return stored(null);
    return stored(Object.freeze({ row: Object.freeze({ kind: r.kind, openedAt: r.opened_at, confirmedAt: r.confirmed_at, usedAt: r.used_at }), digest: r.digest, counts: r.counts }));
  });
}

/**
 * The statements that confirm one, for commitOwnerCode's batch, with the
 * Audit entry. The whole batch fails, so no code is spent, when it is
 * confirmed already (the UPDATE names only the row, and the table refuses a
 * second time) or is gone (the entry's Subject is then NULL, which the Audit
 * log refuses). Null for a malformed value.
 */
export function confirmStatements(db: D1Database, k: ConfirmationKey, now: number): readonly D1PreparedStatement[] | null {
  if (!keyOk(k) || !isTime(now)) return null;
  return [
    db.prepare("UPDATE owner_confirmations SET confirmed_at = ?3 WHERE reference_hash = ?1 AND session_hash = ?2").bind(k.hash, k.sessionHash, now),
    db
      .prepare("INSERT INTO audit_log (event, subject_id) VALUES ('owner_confirmed', (SELECT s.subject_id FROM owner_confirmations c JOIN owner_sessions s ON s.session_hash = c.session_hash WHERE c.reference_hash = ?1 AND c.session_hash = ?2))")
      .bind(k.hash, k.sessionHash),
  ];
}

/** Uses a confirmed one as this kind, once: what it was opened with, or null when it isn't there to use. Asked as another kind, nothing is used up. */
export function useConfirmation(db: D1Database, k: ConfirmationKey, kind: string, now: number): Promise<Stored<{ readonly kind: string; readonly digest: string } | null>> {
  if (!keyOk(k) || !isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const r = await db
      .prepare("UPDATE owner_confirmations SET used_at = ?4 WHERE reference_hash = ?1 AND session_hash = ?2 AND kind = ?3 AND confirmed_at IS NOT NULL AND used_at IS NULL RETURNING kind, digest")
      .bind(k.hash, k.sessionHash, kind, now)
      .first<{ kind: string; digest: string }>();
    return stored(r === null ? null : Object.freeze({ kind: r.kind, digest: r.digest }));
  });
}

/** Ends one before its time: a lockout does. One that isn't there is not an error. */
export function endConfirmation(db: D1Database, k: ConfirmationKey): Promise<Stored<null>> {
  if (!keyOk(k)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("DELETE FROM owner_confirmations WHERE reference_hash = ?1 AND session_hash = ?2").bind(k.hash, k.sessionHash).run();
    return stored(null);
  });
}
