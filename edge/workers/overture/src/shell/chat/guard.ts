// ChatGuard (OVT-0005), Overture's own SQLite-backed Durable Object: the one
// place the chat counts things exactly. PR 1 gives it the redeemed-token
// record: Turnstile's own reuse detection is eventually consistent, so each
// redeemed token's SHA-256 is kept for its 300-second life and a second use
// is refused. A Durable Object runs one call at a time and its SQL is
// synchronous, so the check and the record are one atomic step. It holds
// hashes only, never a token, and deletes each when its life ends (an alarm
// sweeps what no later call reached).
import { DurableObject } from "cloudflare:workers";

/** A Turnstile token's life (Cloudflare's server-side validation). */
export const TOKEN_LIFE_SECONDS = 300;
/** The one guard object's name in each environment's namespace. */
export const GUARD_OBJECT = "chat";
const HASH = /^[0-9a-f]{64}$/;

export type Redeemed = { readonly ok: boolean };

export class ChatGuard extends DurableObject<Record<string, unknown>> {
  #ready = false;

  #schema(): void {
    if (this.#ready) return;
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS redeemed (hash TEXT PRIMARY KEY, until INTEGER NOT NULL) WITHOUT ROWID");
    this.#ready = true;
  }

  /**
   * Records the token whose SHA-256 is `hash` as redeemed at `now` (Unix
   * seconds) and answers ok, or answers not ok when it was redeemed within
   * its life already. Anything malformed is refused and writes nothing.
   */
  async redeem(hash: unknown, now: unknown): Promise<Redeemed> {
    if (typeof hash !== "string" || !HASH.test(hash) || typeof now !== "number" || !Number.isSafeInteger(now) || now < 0) return { ok: false };
    this.#schema();
    this.ctx.storage.sql.exec("DELETE FROM redeemed WHERE until <= ?", now);
    const seen = this.ctx.storage.sql.exec("SELECT 1 AS seen FROM redeemed WHERE hash = ?", hash).toArray();
    if (seen.length > 0) return { ok: false };
    this.ctx.storage.sql.exec("INSERT INTO redeemed (hash, until) VALUES (?, ?)", hash, now + TOKEN_LIFE_SECONDS);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + TOKEN_LIFE_SECONDS * 1000);
    return { ok: true };
  }

  /** How many redeemed tokens are recorded (tests read it; it says nothing about which). */
  redeemedCount(): number {
    this.#schema();
    const row = this.ctx.storage.sql.exec("SELECT COUNT(*) AS n FROM redeemed").toArray()[0];
    return typeof row?.["n"] === "number" ? row["n"] : 0;
  }

  /** Sweeps every record whose life has ended, and comes back while any remain. */
  async alarm(): Promise<void> {
    this.#schema();
    const now = Math.floor(Date.now() / 1000);
    this.ctx.storage.sql.exec("DELETE FROM redeemed WHERE until <= ?", now);
    const left = this.ctx.storage.sql.exec("SELECT MIN(until) AS next FROM redeemed").toArray()[0]?.["next"];
    if (typeof left === "number") await this.ctx.storage.setAlarm(left * 1000);
  }
}
