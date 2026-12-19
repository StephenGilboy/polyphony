// ChatGuard (OVT-0005), Overture's own SQLite-backed Durable Object: the one
// place the chat counts things exactly. PR 1 gives it the redeemed-token
// record: Turnstile's own reuse detection is eventually consistent, so each
// redeemed token's SHA-256 is kept for its 300-second life and a second use
// is refused. A Durable Object runs one call at a time and its SQL is
// synchronous, so the check and the record are one atomic step. It holds
// hashes only, never a token, and deletes each when its life ends (an alarm
// sweeps what no later call reached). PR 2 adds the daily cap (D-29): per
// model per UTC day, the requests and tokens used, where a reservation is
// counted when it is made (checked and counted in one step, so concurrent
// turns can never pass the cap) and settled to the usage reported after the
// call. A reservation never settled stays counted whole. Past days are
// deleted by the same alarm.
import { DurableObject } from "cloudflare:workers";
import { capDay, fits, reportedUsage, settleDelta } from "../../domain/chat/cap.ts";
import type { Cap } from "../../domain/chat/limits.ts";

/** A Turnstile token's life (Cloudflare's server-side validation). */
export const TOKEN_LIFE_SECONDS = 300;
/** The one guard object's name in each environment's namespace. */
export const GUARD_OBJECT = "chat";
const HASH = /^[0-9a-f]{64}$/;

export type Redeemed = { readonly ok: boolean };
/** `full`: the cap has no room for it; without it, the call itself was malformed (a bug, not a visitor's doing). */
export type Reserved = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly full: boolean };
export type Settled = { readonly ok: boolean; readonly over?: boolean };

const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const CODE = /^[a-z][a-z0-9-]{0,31}$/;
const RESERVATION = /^[0-9a-f-]{36}$/;
const count = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max;

function capOf(v: unknown): Cap | null {
  if (v === null || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  return count(c["requests"], 1e9) && count(c["tokens"], 1e12) ? { requests: c["requests"], tokens: c["tokens"] } : null;
}

export class ChatGuard extends DurableObject<Record<string, unknown>> {
  #ready = false;

  #schema(): void {
    if (this.#ready) return;
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS redeemed (hash TEXT PRIMARY KEY, until INTEGER NOT NULL) WITHOUT ROWID");
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS used (day TEXT NOT NULL, model TEXT NOT NULL, requests INTEGER NOT NULL, tokens INTEGER NOT NULL, PRIMARY KEY (day, model)) WITHOUT ROWID");
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, day TEXT NOT NULL, model TEXT NOT NULL, tokens INTEGER NOT NULL) WITHOUT ROWID");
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
    const want = Date.now() + TOKEN_LIFE_SECONDS * 1000;
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > want) await this.ctx.storage.setAlarm(want);
    return { ok: true };
  }

  /**
   * Reserves `tokens` of `model`'s cap for `day` (UTC, YYYY-MM-DD) and counts
   * one request, or refuses (`full`) when either would pass `cap`. The check and the
   * count are one step. Anything malformed is refused, not `full`, and counts nothing.
   */
  async reserve(model: unknown, day: unknown, tokens: unknown, cap: unknown): Promise<Reserved> {
    const c = capOf(cap);
    if (typeof model !== "string" || !CODE.test(model) || typeof day !== "string" || !DAY.test(day) || !count(tokens, 1e9) || c === null) return { ok: false, full: false };
    this.#schema();
    const sql = this.ctx.storage.sql;
    const row = sql.exec("SELECT requests, tokens FROM used WHERE day = ? AND model = ?", day, model).toArray()[0];
    const used = { requests: Number(row?.["requests"] ?? 0), tokens: Number(row?.["tokens"] ?? 0) };
    if (!fits(used, c, tokens)) return { ok: false, full: true };
    const id = crypto.randomUUID();
    sql.exec("INSERT INTO used (day, model, requests, tokens) VALUES (?, ?, 1, ?) ON CONFLICT (day, model) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens", day, model, tokens);
    sql.exec("INSERT INTO reservations (id, day, model, tokens) VALUES (?, ?, ?, ?)", id, day, model, tokens);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    return { ok: true, id };
  }

  /**
   * Settles reservation `id` to the tokens the call reported: counted in
   * full, even past the reservation (`over` says so, for a problem line), or
   * the whole reservation kept when `used` isn't a sound count. A second
   * settle of one reservation does nothing.
   */
  settle(id: unknown, used: unknown): Settled {
    if (typeof id !== "string" || !RESERVATION.test(id)) return { ok: false };
    this.#schema();
    const sql = this.ctx.storage.sql;
    const r = sql.exec("SELECT day, model, tokens FROM reservations WHERE id = ?", id).toArray()[0];
    if (r === undefined) return { ok: false };
    const reserved = Number(r["tokens"]);
    const reported = reportedUsage(used);
    sql.exec("UPDATE used SET tokens = MAX(0, tokens + ?) WHERE day = ? AND model = ?", settleDelta(reserved, reported), r["day"] as string, r["model"] as string);
    sql.exec("DELETE FROM reservations WHERE id = ?", id);
    return { ok: true, over: reported !== null && reported > reserved };
  }

  /** Today's use of `model` on `day` (tests read it). */
  usedOn(model: string, day: string): { requests: number; tokens: number } {
    this.#schema();
    const row = this.ctx.storage.sql.exec("SELECT requests, tokens FROM used WHERE day = ? AND model = ?", day, model).toArray()[0];
    return { requests: Number(row?.["requests"] ?? 0), tokens: Number(row?.["tokens"] ?? 0) };
  }

  /** How many redeemed tokens are recorded (tests read it; it says nothing about which). */
  redeemedCount(): number {
    this.#schema();
    const row = this.ctx.storage.sql.exec("SELECT COUNT(*) AS n FROM redeemed").toArray()[0];
    return typeof row?.["n"] === "number" ? row["n"] : 0;
  }

  /** Sweeps every redeemed record whose life has ended and every day before yesterday, and comes back while any remain. */
  async alarm(): Promise<void> {
    this.#schema();
    const sql = this.ctx.storage.sql;
    const now = Math.floor(Date.now() / 1000);
    sql.exec("DELETE FROM redeemed WHERE until <= ?", now);
    const keep = capDay(now - 86_400);
    sql.exec("DELETE FROM used WHERE day < ?", keep);
    sql.exec("DELETE FROM reservations WHERE day < ?", keep);
    const left = sql.exec("SELECT MIN(until) AS next FROM redeemed").toArray()[0]?.["next"];
    const days = sql.exec("SELECT COUNT(*) AS n FROM used").toArray()[0]?.["n"];
    const next = [typeof left === "number" ? left * 1000 : Infinity, typeof days === "number" && days > 0 ? Date.now() + 86_400_000 : Infinity];
    const when = Math.min(...next);
    if (when !== Infinity) await this.ctx.storage.setAlarm(when);
  }
}
