// What the tests of the Owner's own session and of its confirm page share
// (FER-0013): an Owner with a fixture authenticator, sessions as storage
// holds them, and a real D1 that something happens to on the way.
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_COOKIE, ownerSessionHashInput } from "../../src/domain/grants_view/owner_session.ts";
import { resolveOwnerSession } from "../../src/shell/grants_view/owner_session.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { startup } from "../../src/shell/startup.ts";
import { type D1Database, insertGrantsSession } from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { db, fermataFor, rows } from "./harness.ts";

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
export const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
export const OWNER = identityOf("staging").ownerSubjectId;
export const H = 3600;

export type F = ReturnType<typeof fermataFor>;
export const fermata = (over: Record<string, unknown> = {}): F => fermataFor({ over: { OWNER_TOTP_SECRET: FIXTURE_SECRET, ...over } });

export const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const now = () => Math.floor(Date.now() / 1000);

export async function codeFor(offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

export async function hashOf(f: F, input: string): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  return keyedHash(p.key, input);
}

/** A Grants session for `subject`: its cookie and its row's hash. */
export async function grantsSession(f: F, subject = OWNER): Promise<{ cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, grantsSessionHashInput(id));
  const made = await insertGrantsSession(db, { sessionHash: hash, subjectId: subject, createdAt: now() });
  if (!made.ok) throw new Error(made.error.code);
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

/** An Owner session row written as storage holds it, begun and last used so many seconds ago. */
export async function ownerSession(f: F, o: { readonly begun?: number; readonly seen?: number; readonly mark?: number; readonly subject?: string } = {}): Promise<{ id: string; cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, ownerSessionHashInput(id));
  const begun = now() - (o.begun ?? 0);
  await db.prepare("INSERT INTO owner_sessions (session_hash, subject_id, created_at, lockdown_mark, last_seen) VALUES (?1, ?2, ?3, ?4, ?3)").bind(hash, o.subject ?? OWNER, begun, o.mark ?? 0).run();
  const seen = now() - (o.seen ?? 0);
  if (seen > begun) await db.prepare("UPDATE owner_sessions SET last_seen = ?2 WHERE session_hash = ?1").bind(hash, seen).run();
  return { id, cookie: `${OWNER_COOKIE}=${id}`, hash };
}

export const get = (f: F, cookie: string) => f.send(new Request(`${f.origin}/oauth/grants`, { redirect: "manual", headers: { cookie } }));
export const post = (f: F, path: string, cookie: string, body: Record<string, string> = {}, origin = f.origin) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin }, body: new URLSearchParams(body).toString() }));
export const step = (f: F, cookie: string, code: string) => post(f, "/oauth/grants/owner", cookie, { code });

export const cookiesOf = (r: Response) => r.headers.getSetCookie();
export const cookieNamed = (r: Response, name: string) => cookiesOf(r).find((c) => c.startsWith(`${name}=`));
export const sent = (r: Response) => cookiesOf(r).map((c) => c.split(";")[0]).join("; ");
export const events = async () => (await rows("audit_log")).map((e) => e["event"]);
export const press = (): Promise<unknown> => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'cli')").run();
export const clear = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'cli')").run();

/** Who the session in this Cookie header stands for, as the Owner's pages will ask. */
export async function resolve(f: F, cookie: string | null) {
  const [p, s] = [await pagesFor(f.env), await startup(f.env)];
  if (p === null || !s.ok) throw new Error("not started");
  return resolveOwnerSession({ cookie, pages: p, db: f.env["DB"] as D1Database, fermata: s.fermata, now: now() });
}

/** The real D1, refusing every query that names `table`. */
export function without(table: string): D1Database {
  const real = db as unknown as D1Database;
  return {
    prepare: (q) => {
      if (q.includes(table)) throw new Error("down");
      return real.prepare(q);
    },
    batch: (s) => real.batch(s),
  };
}

/** The Owner's Grants session past its code step, with no Owner session beside it, begun so many seconds ago: its cookie and its row's hash. */
export async function verifiedSession(f: F, o: { readonly begun?: number; readonly subject?: string } = {}): Promise<{ cookie: string; hash: string }> {
  const id = random();
  const hash = await hashOf(f, grantsSessionHashInput(id));
  await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, 1)").bind(hash, o.subject ?? OWNER, now() - (o.begun ?? 0)).run();
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

/** The real D1, with `before` run once just before the nth batch: the Owner step's first batch reserves the guess, its second commits. */
export function beforeBatch(n: number, before: () => Promise<unknown>): D1Database {
  const real = db as unknown as D1Database;
  let seen = 0;
  return {
    prepare: (q) => real.prepare(q),
    batch: async (s) => {
      seen += 1;
      if (seen === n) await before();
      return real.batch(s);
    },
  };
}

/** The code in the newest mail that brings one (FER-0019), as it is shown there. */
export function mailedCode(f: { readonly mail: { readonly sent: readonly { readonly text: string }[] } }): string {
  const code = f.mail.sent.map((m) => /^ {2}Code: ([A-Z2-7]{4}-[A-Z2-7]{4})$/m.exec(m.text)?.[1]).findLast((c) => c !== undefined);
  if (code === undefined) throw new Error("no code was mailed");
  return code;
}
