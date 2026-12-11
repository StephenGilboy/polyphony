// Sign-in link records (FER-0002, FU-441, D-240, D-245). FER-0003 mints,
// hashes and mails the links; this stores a record and consumes it. The
// consume is one guarded UPDATE ... RETURNING: of any number of concurrent
// consumes exactly one gets the row. A used link and an unknown one get
// the same answer. Whether a consumed link was still usable is
// Counterpoint's signInLinkState on the creation time, the caller's call.
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

export type SignInLinkRecord = { readonly tokenHash: string; readonly email: string; readonly createdAt: number };

/** What a consume hands back, once. */
export type ConsumedLink = { readonly email: string; readonly createdAt: number };

/** Stores a new record. The table refuses a hash that isn't 64 lower-case hex characters. */
export function insertSignInLink(db: D1Database, link: SignInLinkRecord): Promise<Stored<null>> {
  if (!isTime(link.createdAt)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, ?2, ?3)").bind(link.tokenHash, link.email, link.createdAt).run();
    return stored(null);
  });
}

/** Marks the link used at now if it was unused; answers its email and creation time, or null if it was used or never existed. */
export function consumeSignInLink(db: D1Database, tokenHash: string, now: number): Promise<Stored<ConsumedLink | null>> {
  if (!isTime(now)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db
      .prepare("UPDATE sign_in_links SET used_at = ?2 WHERE token_hash = ?1 AND used_at IS NULL RETURNING email, created_at")
      .bind(tokenHash, now)
      .first<{ email: string; created_at: number }>();
    return stored(row === null ? null : Object.freeze({ email: row.email, createdAt: row.created_at }));
  });
}
