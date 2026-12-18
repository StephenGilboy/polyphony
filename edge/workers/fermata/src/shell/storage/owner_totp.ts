// The Owner's Authenticator enrolments (FER-0012, D-374; migration 0013).
// PR 1 reads the Live one; the Grants page (PR 2b) writes them.
import { type D1Database, type Stored, failed, once, stored } from "./d1.ts";

const SUBJECT = /^[A-Za-z0-9_-]{43}$/;

/** The Owner's Live enrolment as stored: still sealed. */
export interface LiveEnrolment {
  readonly enrolmentId: string;
  readonly sealed: string;
  readonly iv: string;
  readonly replacesFp: string;
}

/** The Owner's Live enrolment (confirmed, not replaced), or null for none: one indexed read. */
export function readLiveEnrolment(db: D1Database, owner: string): Promise<Stored<LiveEnrolment | null>> {
  if (!SUBJECT.test(owner)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("SELECT enrolment_id AS id, sealed, iv, replaces_fp AS fp FROM owner_totp_enrolments WHERE owner_subject = ?1 AND confirmed_at IS NOT NULL AND replaced_at IS NULL")
      .bind(owner)
      .first<{ id: string; sealed: string; iv: string; fp: string }>();
    return stored(row === null ? null : Object.freeze({ enrolmentId: row.id, sealed: row.sealed, iv: row.iv, replacesFp: row.fp }));
  });
}
