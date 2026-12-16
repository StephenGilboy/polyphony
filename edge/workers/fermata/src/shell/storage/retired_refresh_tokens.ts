// Retired refresh tokens (FU-725, D-357): hashes of refresh tokens a
// rotation took out of use, per Grant, so a later presentation is reuse.
import { type D1Database, type Stored, failed, once, stored } from "./d1.ts";

const HASH = /^[0-9a-f]{64}$/;
const okGrant = (g: string) => g.length >= 1 && g.length <= 64;

/** Records that the refresh token hashing to tokenHash is retired from grantId; a second record of it changes nothing. */
export function retireRefreshToken(db: D1Database, grantId: string, tokenHash: string): Promise<Stored<true>> {
  if (!HASH.test(tokenHash) || !okGrant(grantId)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    await db.prepare("INSERT OR IGNORE INTO retired_refresh_tokens (token_hash, grant_id) VALUES (?1, ?2)").bind(tokenHash, grantId).run();
    return stored(true as const);
  });
}

/** Whether the refresh token hashing to tokenHash was retired from grantId. */
export function refreshTokenRetired(db: D1Database, grantId: string, tokenHash: string): Promise<Stored<boolean>> {
  if (!HASH.test(tokenHash) || !okGrant(grantId)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const row = await db.prepare("SELECT 1 AS hit FROM retired_refresh_tokens WHERE token_hash = ?1 AND grant_id = ?2").bind(tokenHash, grantId).first<{ hit: number }>();
    return stored(row !== null);
  });
}
