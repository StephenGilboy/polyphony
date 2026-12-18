// The Owner's backup codes (FER-0008, D-36; migration 0008). A code is
// stored only as its keyed hash and is found in the Owner's live set as
// unspent, spent or not at all. Spending is part of the commit that
// releases (commitOwnerCode, or the hold's own release batch), never a
// statement of its own here.
import { type D1Database, type D1PreparedStatement, type Stored, failed, isTime, once, stored } from "./d1.ts";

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

/** How many of the Owner's live set are unspent, out of how many, and whether a set was ever made (FER-0008 PR 3 and 4, FER-0012 PR 3 show it). */
export function unspentBackupCodes(db: D1Database, owner: string): Promise<Stored<{ readonly live: boolean; readonly unspent: number; readonly size: number }>> {
  if (!SUBJECT.test(owner)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("SELECT s.set_id AS id, (SELECT count(*) FROM owner_backup_codes c WHERE c.set_id = s.set_id AND c.spent_at IS NULL) AS n, (SELECT count(*) FROM owner_backup_codes c WHERE c.set_id = s.set_id) AS size FROM owner_backup_sets s WHERE s.owner_subject = ?1 AND s.replaced_at IS NULL")
      .bind(owner)
      .first<{ id: string; n: number; size: number }>();
    return stored(Object.freeze(row === null ? { live: false, unspent: 0, size: 0 } : { live: true, unspent: row.n, size: row.size }));
  });
}

const SET = /^[0-9a-f]{32}$/;

/** Whether any of these hashes is stored already, in any set: code_hash is the key across sets (PR 2 code review note 3). One read. */
export function anyBackupHashStored(db: D1Database, hashes: readonly string[]): Promise<Stored<boolean>> {
  if (hashes.length === 0 || !hashes.every((h) => HASH.test(h))) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db.prepare("SELECT 1 AS found FROM owner_backup_codes WHERE code_hash IN (SELECT value FROM json_each(?1)) LIMIT 1").bind(JSON.stringify(hashes)).first<{ found: number }>();
    return stored(row !== null);
  });
}

/**
 * The statements that replace the Owner's live set with a new one: mark
 * the live set replaced, add the new set, add its hashes. They go in the
 * batch that commits the Owner code (commitOwnerCode's also), so all of it
 * happens or none does, and migration 0008's triggers refuse anything else.
 * Null when an input isn't one the migration would take.
 */
export function replaceBackupSet(db: D1Database, r: { readonly owner: string; readonly setId: string; readonly hashes: readonly string[]; readonly now: number }): readonly D1PreparedStatement[] | null {
  if (!SUBJECT.test(r.owner) || !SET.test(r.setId) || !isTime(r.now) || r.hashes.length === 0 || !r.hashes.every((h) => HASH.test(h)) || new Set(r.hashes).size !== r.hashes.length) return null;
  return [
    db.prepare("UPDATE owner_backup_sets SET replaced_at = ?2 WHERE owner_subject = ?1 AND replaced_at IS NULL").bind(r.owner, r.now),
    db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, ?3)").bind(r.setId, r.owner, r.now),
    db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) SELECT value, ?2 FROM json_each(?1)").bind(JSON.stringify(r.hashes), r.setId),
  ];
}
