// The Owner's backup codes (FER-0008, D-36; migration 0008). A code is
// stored only as its keyed hash and is found in the Owner's live set as
// unspent, spent or not at all. Spending is part of the commit that
// releases (commitOwnerCode, or the hold's own release batch), never a
// statement of its own here.
import { type D1Database, type Stored, failed, once, stored } from "./d1.ts";

const SUBJECT = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[0-9a-f]{64}$/;

/** What the Owner's live set holds for a code's hash: Counterpoint's BackupFound. */
export type BackupFound = "Unspent" | "Spent" | "Unknown";

/** Looks a code's hash up in the Owner's live set: one indexed read. A replaced set's codes are Unknown. */
export function findBackupCode(db: D1Database, owner: string, codeHash: string): Promise<Stored<BackupFound>> {
  if (!SUBJECT.test(owner) || !HASH.test(codeHash)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("SELECT c.spent_at AS spent FROM owner_backup_codes c JOIN owner_backup_sets s ON s.set_id = c.set_id WHERE c.code_hash = ?1 AND s.owner_subject = ?2 AND s.replaced_at IS NULL")
      .bind(codeHash, owner)
      .first<{ spent: number | null }>();
    if (row === null) return stored("Unknown" as const);
    return stored(row.spent === null ? ("Unspent" as const) : ("Spent" as const));
  });
}

/** How many of the Owner's live set are unspent, and whether a set was ever made (FER-0008 PR 3 and 4 show it). */
export function unspentBackupCodes(db: D1Database, owner: string): Promise<Stored<{ readonly live: boolean; readonly unspent: number }>> {
  if (!SUBJECT.test(owner)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("SELECT s.set_id AS id, (SELECT count(*) FROM owner_backup_codes c WHERE c.set_id = s.set_id AND c.spent_at IS NULL) AS n FROM owner_backup_sets s WHERE s.owner_subject = ?1 AND s.replaced_at IS NULL")
      .bind(owner)
      .first<{ id: string; n: number }>();
    return stored(Object.freeze(row === null ? { live: false, unspent: 0 } : { live: true, unspent: row.n }));
  });
}
