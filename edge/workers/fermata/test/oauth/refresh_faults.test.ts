// FU-944: storage faults during refresh answer try again. Whatever store
// fails, and whenever, the answer is 503 temporarily_unavailable (the OAuth
// error a client retries; an answer it can't read starts a new sign-in), no
// token goes out, and the same refresh token works once the store does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { type KvLike, auditFor, db, fermataFor, grantOf, registered } from "./harness.ts";

freshStorePerTest();
afterEach(() => vi.useRealTimers());

type F = ReturnType<typeof fermataFor>;
type Pair = { access_token: string; refresh_token: string };
type Statement = { bind(...v: unknown[]): Statement; run(): Promise<unknown>; first(): Promise<unknown>; all(): Promise<unknown> };

const RETIRE = "INSERT OR IGNORE INTO retired_refresh_tokens";
const RETIRED = "SELECT 1 AS hit FROM retired_refresh_tokens";
const GRANTED = "SELECT EXISTS (SELECT 1 FROM audit_log";

async function signedIn() {
  const f = fermataFor();
  const clientId = await registered(f);
  const { tokens } = await f.client.signInAndRedeem(clientId);
  return { f, clientId, t1: tokens.refresh_token ?? "" };
}

async function rotate(f: F, clientId: string, refreshToken: string): Promise<Pair> {
  const r = await f.client.refresh(clientId, refreshToken);
  expect(r.status).toBe(200);
  return (await r.json()) as Pair;
}

async function expectTryAgain(r: Response): Promise<void> {
  expect(r.status).toBe(503);
  expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(r.headers.get("cache-control")).toBe("no-store");
  expect(await r.json()).toEqual({ error: "temporarily_unavailable", error_description: "Try again later" });
}

/** D1 whose statements starting with `sql` fail: before they run, or (`lost`) after, when only the answer is lost. `nth` picks which one (all by default). */
function failing(rules: readonly { readonly sql: string; readonly lost?: true; readonly nth?: number }[]) {
  const seen = rules.map(() => 0);
  const wrap = (s: Statement, lost: boolean): Statement => {
    const end = (run: () => Promise<unknown>) => async () => {
      if (lost) await run();
      throw new Error("d1 down");
    };
    return { bind: (...v) => wrap(s.bind(...v), lost), run: end(() => s.run()), first: end(() => s.first()), all: end(() => s.all()) };
  };
  return {
    prepare: (q: string) => {
      const real = db.prepare(q) as unknown as Statement;
      const i = rules.findIndex((r) => q.startsWith(r.sql));
      const rule = rules[i];
      if (rule === undefined) return real;
      seen[i] = (seen[i] ?? 0) + 1;
      return rule.nth === undefined || rule.nth === seen[i] ? wrap(real, rule.lost === true) : real;
    },
    batch: (s: Parameters<typeof db.batch>[0]) => db.batch(s),
  };
}

/** KV whose nth read or write of a key starting with `prefix` fails. */
function failingKv(real: KvLike, op: "get" | "put", prefix: string, nth: number): KvLike {
  let seen = 0;
  const trip = (k: string) => {
    if (k.startsWith(prefix) && ++seen === nth) throw new Error("kv down");
  };
  return {
    get: async (k, o) => (op === "get" && trip(k), real.get(k, o)),
    put: async (k, v, o) => (op === "put" && trip(k), real.put(k, v, o)),
    delete: (k) => real.delete(k),
    list: (o) => real.list(o),
  };
}

/** Runs one refresh with a store broken, then puts the store back. */
async function broken(f: F, key: "DB" | "OAUTH_KV", store: unknown, run: () => Promise<Response>): Promise<{ response: Response; lines: string[] }> {
  const real = f.env[key];
  f.env[key] = store;
  try {
    const { result, lines } = await captured(run);
    return { response: result, lines };
  } finally {
    f.env[key] = real;
  }
}

const ends = async (token: string) => (await auditFor(grantOf(token))).map((e) => e["event"]).filter((e) => e !== "refreshed" && e !== "granted");

describe("security: storage faults during refresh answer try again (FU-944)", () => {
  const D1: readonly [string, Parameters<typeof failing>[0]][] = [
    ["Lockdown can't be read", [{ sql: "SELECT (SELECT state FROM lockdown_events" }]],
    ["the Grant's standing can't be read", [{ sql: GRANTED }]],
    ["the Audit entry can't be written", [{ sql: "INSERT INTO audit_log" }]],
    ["the token that leaves can't be recorded", [{ sql: RETIRE }]],
    ["that record's answer is lost and it can't be looked up", [{ sql: RETIRE, lost: true }, { sql: RETIRED }]],
  ];
  for (const [name, rules] of D1) {
    it(`given ${name}, then no token goes out, and the same token works once D1 does`, async () => {
      const { f, clientId, t1 } = await signedIn();
      const second = await rotate(f, clientId, t1);
      const { response } = await broken(f, "DB", failing(rules), () => f.client.refresh(clientId, second.refresh_token));
      await expectTryAgain(response);
      const third = await rotate(f, clientId, second.refresh_token);
      expect((await f.authority().validateToken(third.access_token)).ok).toBe(true);
      expect(await ends(t1)).toEqual([]);
    });
  }

  const KV: readonly [string, "get" | "put", string, number][] = [
    ["the Grant's record can't be read before the library acts", "get", "grant:", 1],
    ["the library can't read the Grant's record", "get", "grant:", 2],
    ["the client can't be read", "get", "client:", 1],
    ["the rotated Grant can't be written", "put", "grant:", 1],
    ["the new Access token can't be written", "put", "token:", 1],
  ];
  for (const [name, op, prefix, nth] of KV) {
    it(`given ${name}, then no token goes out, and the same token works once KV does`, async () => {
      const { f, clientId, t1 } = await signedIn();
      const second = await rotate(f, clientId, t1);
      const { response, lines } = await broken(f, "OAUTH_KV", failingKv(f.kv, op, prefix, nth), () => f.client.refresh(clientId, second.refresh_token));
      await expectTryAgain(response);
      for (const secret of ["kv down", second.refresh_token, second.refresh_token.split(":")[2] ?? ""]) expect(lines.join()).not.toContain(secret);
      const third = await rotate(f, clientId, second.refresh_token);
      expect((await f.authority().validateToken(third.access_token)).ok).toBe(true);
      expect(await ends(t1)).toEqual([]);
    });
  }

  it("given the record of the token that leaves is written but its answer is lost, then a read finds it and the tokens go out", async () => {
    const { f, clientId, t1 } = await signedIn();
    const second = await rotate(f, clientId, t1);
    const { response } = await broken(f, "DB", failing([{ sql: RETIRE, lost: true }]), () => f.client.refresh(clientId, second.refresh_token));
    expect(response.status).toBe(200);
    expect((await f.authority().validateToken(((await response.json()) as Pair).access_token)).ok).toBe(true);
  });

  it("given a spent token and a Grant's record that can't be read, then it gets no token, and ends the Grant once KV is back", async () => {
    const { f, clientId, t1 } = await signedIn();
    await rotate(f, clientId, t1);
    const retried = await rotate(f, clientId, t1);
    const { response } = await broken(f, "OAUTH_KV", failingKv(f.kv, "get", "grant:", 1), () => f.client.refresh(clientId, t1));
    await expectTryAgain(response);
    expect((await f.authority().validateToken(retried.access_token)).ok).toBe(true);
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
  });
});

describe("security: a lost response retried while D1 fails (FU-944, D-357's one-step grace)", () => {
  // The client's answer to t1 was lost, so it presents t1 again: the token that leaves is recorded first, t1 itself after the rotation.
  const retried = async (rules: Parameters<typeof failing>[0]) => {
    const s = await signedIn();
    const lost = await rotate(s.f, s.clientId, s.t1);
    const { response, lines } = await broken(s.f, "DB", failing(rules), () => s.f.client.refresh(s.clientId, s.t1));
    return { ...s, lost, response, lines };
  };

  for (const nth of [1, 2]) {
    it(`given record ${nth} of 2 isn't written, then no token goes out, and the client isn't sent to sign in again`, async () => {
      const { f, clientId, t1, response, lines } = await retried([{ sql: RETIRE, nth }]);
      await expectTryAgain(response);
      expect(lines.join()).toContain("refresh_retire_failed");
      const next = await rotate(f, clientId, t1);
      expect((await f.authority().validateToken(next.access_token)).ok).toBe(true);
      expect(await ends(t1)).toEqual([]);
      // The grace is still one step: t1 is spent now.
      expect((await f.client.refresh(clientId, t1)).status).toBe(400);
      expect(await ends(t1)).toEqual(["revoked"]);
    });
  }

  it("given t1's record is written but D1's answer is lost, then a read finds it and the tokens go out: the client isn't locked out by a good write", async () => {
    const { f, clientId, t1, response } = await retried([{ sql: RETIRE, nth: 2, lost: true }]);
    expect(response.status).toBe(200);
    const next = await rotate(f, clientId, ((await response.json()) as Pair).refresh_token);
    expect((await f.authority().validateToken(next.access_token)).ok).toBe(true);
    expect(await ends(t1)).toEqual([]);
  });

  it("given neither the record nor the read that checks it, then no token goes out", async () => {
    // The spent-token read before the library is the first; the check after the write is the second.
    const { response } = await retried([{ sql: RETIRE, nth: 2 }, { sql: RETIRED, nth: 2 }]);
    await expectTryAgain(response);
  });

  it("given a faulted retry, when the token that was live is then used, then it is still the client's: a fault ends nothing", async () => {
    const { f, clientId, lost, response, t1 } = await retried([{ sql: GRANTED }]);
    await expectTryAgain(response);
    const next = await rotate(f, clientId, lost.refresh_token);
    expect((await f.authority().validateToken(next.access_token)).ok).toBe(true);
    expect(await ends(t1)).toEqual([]);
  });

  it("given a faulted retry that rotated nothing out to anyone, when the other token is presented after the retry works, then it is reuse and the Grant ends", async () => {
    const { f, clientId, t1, lost, response } = await retried([{ sql: RETIRE, nth: 2 }]);
    await expectTryAgain(response);
    const live = await rotate(f, clientId, t1);
    expect((await f.client.refresh(clientId, lost.refresh_token)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
    expect((await f.authority().validateToken(live.access_token)).ok).toBe(false);
  });

  it("given another client presents a Grant's token, then nothing of the Grant is recorded as spent", async () => {
    const { f, clientId, t1 } = await signedIn();
    const other = await registered(f);
    const second = await rotate(f, clientId, t1);
    expect((await f.client.refresh(other, second.refresh_token)).status).toBe(400);
    expect((await db.prepare("SELECT * FROM retired_refresh_tokens").all()).results).toEqual([]);
    await rotate(f, clientId, t1);
  });
});
