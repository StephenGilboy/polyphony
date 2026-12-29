// FER-0004's Workers-pool harness: Fermata's app built with the testkit's
// sign-in (the test entry; production's entry point uses the email sign-in),
// a fresh env object per test (startup and the OAuth server are kept per env
// object), real local D1 and KV, a recording send_email binding
// (FER-0003 PR 4), the scripted client, and the TokenAuthority entrypoint.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { testClient } from "@polyphony/testkit/fermata/client";
import { testSignIn } from "@polyphony/testkit/fermata/sign-in";
import { screenKind } from "../../src/domain/oauth/connects.ts";
import { OWNER_GRANT_COOKIE, ownerGrantHashInput, ownerGrantMarkInput } from "../../src/domain/owner_grant/pending.ts";
import { fermataApp } from "../../src/shell/oauth/app.ts";
import { TokenAuthority } from "../../src/shell/oauth/authority.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { readPendingOwnerGrant } from "../../src/shell/storage/index.ts";
import { type Env, oauthOf } from "../fixtures/config.ts";
import { accessRunKey, arriving, envWith } from "../helpers.ts";
import { db, rows } from "../storage/fixtures.ts";
import { afterEach, beforeEach, vi } from "vitest";

export const VISITOR_EMAIL = "visitor@example.test";

export type KvLike = {
  get(key: string, opts?: unknown): Promise<unknown>;
  put(key: string, value: string, opts?: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts?: unknown): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
};

// Local KV outlives a test (D1 is reset by freshStorePerTest): every test starts with no clients, Grants or tokens.
beforeEach(async () => {
  const kv = workerEnv["OAUTH_KV"] as KvLike;
  let cursor: string | undefined;
  do {
    const page = await kv.list(cursor === undefined ? {} : { cursor });
    for (const k of page.keys) await kv.delete(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);
  // So does local R2: every test starts with an empty safety log.
  const log = workerEnv["SAFETY_LOG"] as R2Like;
  for (const o of (await log.list()).objects) await log.delete(o.key);
});

export type R2Like = {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, value: string): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(): Promise<{ objects: { key: string }[] }>;
};

/** Every entry in the safety log, by key. */
export async function safetyLog(): Promise<Record<string, Record<string, unknown>>> {
  const log = workerEnv["SAFETY_LOG"] as R2Like;
  const all: Record<string, Record<string, unknown>> = {};
  for (const o of (await log.list()).objects) all[o.key] = JSON.parse((await (await log.get(o.key))?.text()) ?? "null") as Record<string, unknown>;
  return all;
}

/** A safety log whose bucket refuses every write. */
export const FULL_LOG = { put: () => Promise.reject(new Error("r2 down")), list: () => Promise.reject(new Error("r2 down")) };

/**
 * Holds the clock still from the start of each test in the calling file, at
 * the real time (D1's triggers compare a row with D1's own clock). A test that
 * makes an Owner code and then sends it needs this: without it a 30-second
 * step can end in between, and the code is one step older than the test says.
 * Call it after freshStorePerTest(). vi.setSystemTime moves the held clock.
 */
export function holdClockPerTest(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/** A send_email binding that records what it was asked to send, or throws `failWith` as Email Service does. */
export function recordingMail(failWith?: { code?: string; message?: string }) {
  const sent: { to: string; from: string; subject: string; text: string }[] = [];
  return {
    sent,
    async send(m: { to: string; from: string; subject: string; text: string }) {
      if (failWith !== undefined) throw Object.assign(new Error(failWith.message ?? "send failed"), failWith.code === undefined ? {} : { code: failWith.code });
      sent.push(m);
      return { messageId: `fixture-${sent.length}` };
    },
  };
}

/** The testkit's sign-in: an approval with no code, so a Private Scope is held and its code still to come. */
export function signInAs(email: string, decision: "approve" | "deny" = "approve") {
  const seam = testSignIn(email, decision);
  const run: Parameters<typeof fermataApp>[0]["run"] = (request, authRequest, clientLabel, preview) => seam.run(request, authRequest, clientLabel, preview as Parameters<typeof seam.run>[3]);
  return { calls: seam.calls, run };
}

/** A Fermata to talk to: its env, the app with a test sign-in for `email`, a client, and the TokenAuthority. */
export function fermataFor(opts: { email?: string; env?: Env; over?: Record<string, unknown>; signIn?: Parameters<typeof fermataApp>[0]; grants?: Parameters<typeof fermataApp>[2]; fetchCerts?: Parameters<typeof fermataApp>[1] } = {}) {
  const which = opts.env ?? "staging";
  const mail = recordingMail();
  const env = envWith({ SIGN_IN_MAIL: mail, ...opts.over });
  const signIn: Parameters<typeof fermataApp>[0] & { readonly calls?: { readonly label: string }[] } = opts.signIn ?? signInAs(opts.email ?? VISITOR_EMAIL);
  // The run's own certs, not the real fetch: some tests replace the global fetch. Tests of the default Worker cover the real one.
  const app = fermataApp(signIn, opts.fetchCerts ?? (async () => (await accessRunKey()).jwksJson), opts.grants);
  const send = async (request: Request): Promise<Response> => {
    const ctx = createExecutionContext();
    const r = await app.fetch(await arriving(request), env, ctx);
    await waitOnExecutionContext(ctx);
    return r;
  };
  const { issuer, resource, origin } = oauthOf(which);
  const client = testClient({ send, origin, issuer, resource });
  const authority = () => new TokenAuthority(createExecutionContext(), env);
  return { env, app, send, client, signIn, issuer, resource, origin, authority, kv: env["OAUTH_KV"] as KvLike, mail: env["SIGN_IN_MAIL"] as ReturnType<typeof recordingMail> };
}

/** Registers a DCR client named "Fixture Client" and answers its id. */
export async function registered(f: ReturnType<typeof fermataFor>, metadata: Record<string, unknown> = {}): Promise<string> {
  const r = await f.client.register(metadata);
  if (r.clientId === null) throw new Error(`registration failed: ${r.response.status}`);
  return r.clientId;
}

/**
 * The waiting screen's form with `code` in it, as a browser that holds
 * `cookie` (its value, or the whole pair) posts it: which screen, the Scopes
 * it showed and its request's mark. connect.test.ts posts what the page
 * itself holds; this is for the tests of what comes after. A cookie that
 * names no request posts the code alone.
 */
export async function waitingForm(f: { readonly env: Readonly<Record<string, unknown>> }, cookie: string, code: string): Promise<string> {
  const pages = await pagesFor(f.env);
  if (pages === null) return new URLSearchParams({ code }).toString();
  const value = cookie.startsWith(`${OWNER_GRANT_COOKIE}=`) ? cookie.slice(OWNER_GRANT_COOKIE.length + 1) : cookie;
  const cookieHash = await keyedHash(pages.key, ownerGrantHashInput(value));
  const read = await readPendingOwnerGrant(db, cookieHash);
  if (!read.ok || read.value === null) return new URLSearchParams({ code }).toString();
  const { scopes, authQuery } = read.value;
  const page = screenKind(scopes.split(" "), new URLSearchParams(authQuery).get("redirect_uri"));
  return new URLSearchParams({ page, shown: scopes, request: await keyedHash(pages.key, ownerGrantMarkInput(cookieHash)), code, decision: "approve" }).toString();
}

/** The Audit log's entries for a Grant, oldest first. */
export async function auditFor(grantId: string): Promise<Record<string, unknown>[]> {
  return (await db.prepare("SELECT * FROM audit_log WHERE grant_id = ?1 ORDER BY id").bind(grantId).all()).results;
}

/** The Grant id a code or token names. */
export function grantOf(token: string): string {
  const g = token.split(":")[1];
  if (g === undefined) throw new Error("no grant id");
  return g;
}

export { db, rows };

/** The SQL text of Fermata's one Lockdown read (storage lockdownRead, the gate's and authorize's). */
const LOCKDOWN_READ = "SELECT (SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1) AS newest,";

/** D1 that is down for everything but the Lockdown read (FER-0009 PR 4), so a store failure past the gate is still what a test reaches. */
export function downPastTheGate() {
  return {
    prepare: (q: string) => {
      if (q.startsWith(LOCKDOWN_READ)) return db.prepare(q);
      throw new Error("d1 down");
    },
    batch: () => Promise.reject(new Error("d1 down")),
  };
}

/** The real D1, except that the Lockdown read finds Lockdown never on: a press that lands just after the gate (FER-0009 PR 4). */
export function pressAfterTheGate() {
  return {
    prepare: (q: string) => db.prepare(q.startsWith(LOCKDOWN_READ) ? "SELECT NULL AS newest, NULL AS since, NULL AS mark" : q),
    batch: (s: Parameters<typeof db.batch>[0]) => db.batch(s),
  };
}
