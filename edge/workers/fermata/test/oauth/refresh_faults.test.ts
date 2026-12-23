// FU-944: storage faults during refresh answer try again. Whatever store
// fails, and whenever, the answer is 503 temporarily_unavailable (the OAuth
// error a client retries; an answer it can't read starts a new sign-in), no
// token goes out, and the same refresh token works once the store does.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { type KvLike, auditFor, db, fermataFor, grantOf, registered } from "./harness.ts";

freshStorePerTest();
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

const spentCount = async () => (await db.prepare("SELECT * FROM retired_refresh_tokens").all()).results.length;

const D1: readonly [string, Parameters<typeof failing>[0]][] = [
  ["Lockdown can't be read", [{ sql: "SELECT (SELECT state FROM lockdown_events" }]],
  ["the Grant's standing can't be read", [{ sql: GRANTED }]],
  ["the Audit entry can't be written", [{ sql: "INSERT INTO audit_log" }]],
  ["the token that leaves can't be recorded", [{ sql: RETIRE }]],
  ["that record's answer is lost and it can't be looked up", [{ sql: RETIRE, lost: true }, { sql: RETIRED }]],
];

const KV: readonly [string, "get" | "put", string, number][] = [
  ["the Grant's record can't be read before the library acts", "get", "grant:", 1],
  ["the library can't read the Grant's record", "get", "grant:", 2],
  ["the client can't be read", "get", "client:", 1],
  ["the rotated Grant can't be written", "put", "grant:", 1],
  ["the new Access token can't be written", "put", "token:", 1],
];

describe("security: storage faults during refresh answer try again (FU-944)", () => {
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
    const { response, lines } = await broken(f, "OAUTH_KV", failingKv(f.kv, "get", "grant:", 1), () => f.client.refresh(clientId, t1));
    await expectTryAgain(response);
    expect(lines.join()).toContain("refresh_grant_read_failed");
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

  const faults: readonly (readonly [string, "DB" | "OAUTH_KV", (f: F) => unknown])[] = [
    ...D1.map(([name, rules]) => [name, "DB", () => failing(rules)] as const),
    ...KV.map(([name, op, prefix, nth]) => [name, "OAUTH_KV", (f: F) => failingKv(f.kv, op, prefix, nth)] as const),
  ];
  for (const [name, key, store] of faults) {
    it(`given ${name}, then the token presented isn't spent: it works once the store does, and nothing ends`, async () => {
      const { f, clientId, t1 } = await signedIn();
      await rotate(f, clientId, t1);
      const { response } = await broken(f, key, store(f), () => f.client.refresh(clientId, t1));
      await expectTryAgain(response);
      const next = await rotate(f, clientId, t1);
      expect((await f.authority().validateToken(next.access_token)).ok).toBe(true);
      expect(await ends(t1)).toEqual([]);
    });
  }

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

  it("given the record of the token that leaves fails, when the retry has worked, then that token is still known as spent: presented again, it ends the Grant", async () => {
    const { f, clientId, t1 } = await signedIn();
    const second = await rotate(f, clientId, t1);
    const { response } = await broken(f, "DB", failing([{ sql: RETIRE }]), () => f.client.refresh(clientId, second.refresh_token));
    await expectTryAgain(response);
    // Nothing rotated, so the Grant's record still names t1 and the retry can record it.
    const third = await rotate(f, clientId, second.refresh_token);
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
    expect((await f.authority().validateToken(third.access_token)).ok).toBe(false);
  });

  it("given the same in the grace, then the token the retry replaced is still known as spent", async () => {
    const { f, clientId, t1, lost, response } = await retried([{ sql: RETIRE, nth: 1 }]);
    await expectTryAgain(response);
    await rotate(f, clientId, t1);
    expect((await f.client.refresh(clientId, lost.refresh_token)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  it("given a spent token and only the read that checks it fails, then it gets no token and nothing rotates; once D1 is back it ends the Grant", async () => {
    const { f, clientId, t1 } = await signedIn();
    await rotate(f, clientId, t1);
    await rotate(f, clientId, t1);
    const key = `grant:${t1.split(":").slice(0, 2).join(":")}`;
    const record = await f.kv.get(key, { type: "json" });
    const { response } = await broken(f, "DB", failing([{ sql: RETIRED, nth: 1 }]), () => f.client.refresh(clientId, t1));
    await expectTryAgain(response);
    expect(await f.kv.get(key, { type: "json" })).toEqual(record);
    expect(await ends(t1)).toEqual([]);
    expect((await f.client.refresh(clientId, t1)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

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

describe("security: a token whose place in the Grant's record isn't known gets no tokens (FU-944)", () => {
  const older: readonly [string, (old: unknown) => unknown][] = [
    ["a record that doesn't name the token", (old) => structuredClone(old)],
    ["no record", () => null],
  ];
  for (const [name, answer] of older) {
    it(`given ${name}, then nothing rotates and no token goes out`, async () => {
      const { f, clientId, t1 } = await signedIn();
      const key = `grant:${t1.split(":").slice(0, 2).join(":")}`;
      const old = await f.kv.get(key, { type: "json" });
      const second = await rotate(f, clientId, t1);
      const now = await f.kv.get(key, { type: "json" });
      let reads = 0;
      const stale: KvLike = {
        get: async (k, o) => (k === key && ++reads === 1 ? answer(old) : f.kv.get(k, o)),
        put: (k, v, o) => f.kv.put(k, v, o),
        delete: (k) => f.kv.delete(k),
        list: (o) => f.kv.list(o),
      };
      const { response } = await broken(f, "OAUTH_KV", stale, () => f.client.refresh(clientId, second.refresh_token));
      await expectTryAgain(response);
      expect(reads).toBe(2);
      expect(await f.kv.get(key, { type: "json" })).toEqual(now);
      expect(await spentCount()).toBe(0);
      await rotate(f, clientId, second.refresh_token);
      expect(await ends(t1)).toEqual([]);
    });
  }
});

describe("security: a refresh the library refuses spends nothing (FU-944)", () => {
  it("given the previous token with a Scope the Grant doesn't hold, then it is refused and the live token isn't recorded as spent", async () => {
    const { f, clientId, t1 } = await signedIn();
    await rotate(f, clientId, t1);
    expect((await f.client.refresh(clientId, t1, { scope: "nothing:real" })).status).toBe(400);
    expect(await spentCount()).toBe(0);
  });

  it("given the previous token with a wrong client secret, then it is refused and the live token isn't recorded as spent", async () => {
    const { f, clientId, secret, t1 } = await secretClient("client_secret_post");
    const refresh = (client_secret: string) => tokenRequest(f, { grant_type: "refresh_token", refresh_token: t1, client_id: clientId, client_secret });
    expect((await refresh(secret)).status).toBe(200);
    expect((await refresh("wrong")).status).toBe(401);
    expect(await spentCount()).toBe(0);
  });
});

describe("a client in a web page can read that it should try again (FU-978)", () => {
  const ORIGIN = "https://app.example.test";
  // The last two are only reached by a lost answer's retry, which presents the previous token.
  const faults: readonly (readonly [string, "DB" | "OAUTH_KV", (f: F) => unknown, "previous"?])[] = [
    ["Fermata's Lockdown read", "DB", () => failing([{ sql: "SELECT (SELECT state FROM lockdown_events" }])],
    ["Fermata's read of the Grant's record", "OAUTH_KV", (f) => failingKv(f.kv, "get", "grant:", 1)],
    ["a read of the library's own", "OAUTH_KV", (f) => failingKv(f.kv, "get", "client:", 1)],
    ["the record of the token that leaves", "DB", () => failing([{ sql: RETIRE }])],
    ["the look-up of a spent token", "DB", () => failing([{ sql: RETIRED, nth: 1 }]), "previous"],
    ["the last record before tokens go out", "DB", () => failing([{ sql: RETIRE, nth: 2 }]), "previous"],
  ];
  for (const [name, key, store, presents] of faults) {
    it(`given ${name} fails, then the answer allows that page's origin and shows it when to retry, as the library's answers do`, async () => {
      const { f, clientId, t1 } = await signedIn();
      const second = await rotate(f, clientId, t1);
      const refresh = (headers: Record<string, string>) => tokenRequest(f, { grant_type: "refresh_token", refresh_token: presents === "previous" ? t1 : second.refresh_token, client_id: clientId }, headers);
      const { response } = await broken(f, key, store(f), () => refresh({ origin: ORIGIN }));
      const cors = (r: Response) => [r.headers.get("access-control-allow-origin"), r.headers.get("vary"), r.headers.get("access-control-allow-credentials")];
      expect(response.headers.get("access-control-expose-headers")).toContain("Retry-After");
      const ours = cors(response);
      await expectTryAgain(response);
      const { response: plain } = await broken(f, key, store(f), () => refresh({}));
      expect(cors(plain)).toEqual([null, null, null]);
      const library = await refresh({ origin: ORIGIN });
      expect(library.status).toBe(200);
      expect(ours).toEqual([ORIGIN, "Origin", null]);
      expect(cors(library)).toEqual(ours);
    });
  }
});

/** A token request exactly as given: no client_id is added. */
const tokenRequest = (f: F, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  f.send(new Request(`${f.origin}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ resource: f.resource, ...fields }).toString() }));

/** Signs in with a client that authenticates; `auth` proves the client on the code exchange. */
async function signInWith(f: F, clientId: string, auth: () => Promise<{ fields?: Record<string, string>; headers?: Record<string, string> }>): Promise<string> {
  const { verifier, challenge } = await pkce();
  const got = f.client.codeFrom(await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
  if (got === null) throw new Error("no code");
  const a = await auth();
  const r = await tokenRequest(f, { grant_type: "authorization_code", code: got.code, redirect_uri: TEST_REDIRECT_URI, code_verifier: verifier, ...a.fields }, a.headers);
  expect(r.status).toBe(200);
  return ((await r.json()) as Pair).refresh_token;
}

async function secretClient(method: "client_secret_basic" | "client_secret_post") {
  const f = fermataFor();
  const { response } = await f.client.register({ token_endpoint_auth_method: method });
  const { client_id: clientId, client_secret: secret } = (await response.json()) as { client_id: string; client_secret: string };
  const basic = (space = " ") => ({ authorization: `Basic${space}${btoa(`${clientId}:${secret}`)}` });
  const t1 = await signInWith(f, clientId, async () => (method === "client_secret_basic" ? { headers: basic() } : { fields: { client_id: clientId, client_secret: secret } }));
  return { f, clientId, secret, basic, t1 };
}

describe("security: the client is the one the library names (FU-944)", () => {
  const DOC = "https://client.example.test/cimd/signed.json";
  const b64 = (v: string | Uint8Array) => btoa(typeof v === "string" ? v : String.fromCharCode(...v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

  /** A signed assertion's claims part with one "=" where base64 is due two: the claims are padded with spaces to that length. */
  const halfPadded = (claims: object) => {
    let json = JSON.stringify(claims);
    while (new TextEncoder().encode(json).length % 3 !== 1) json += " ";
    return `${b64(json)}=`;
  };

  /** A client known by its metadata URL that signs an assertion for each request and never sends client_id. */
  async function assertionClient(claimsPart: (claims: object) => string = (c) => b64(JSON.stringify(c))) {
    const f = fermataFor();
    const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = { ...((await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey), kid: "k1", alg: "ES256", use: "sig" };
    vi.stubGlobal("fetch", async () =>
      Response.json({ client_id: DOC, client_name: "Fixture CIMD Client", redirect_uris: [TEST_REDIRECT_URI], token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_signing_alg: "ES256", jwks: { keys: [jwk] }, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }));
    const auth = async (): Promise<Record<string, string>> => {
      const now = Math.floor(Date.now() / 1000);
      const signed = `${b64(JSON.stringify({ alg: "ES256", kid: "k1", typ: "JWT" }))}.${claimsPart({ iss: DOC, sub: DOC, aud: f.issuer, iat: now, exp: now + 60, jti: crypto.randomUUID() })}`;
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, new TextEncoder().encode(signed)));
      return { client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: `${signed}.${b64(sig)}` };
    };
    const refresh = async (t: string) => tokenRequest(f, { grant_type: "refresh_token", refresh_token: t, ...(await auth()) });
    return { f, auth, refresh, t1: await signInWith(f, DOC, async () => ({ fields: await auth() })) };
  }

  it("given a client that signs an assertion and leaves out client_id, then it refreshes again and again, and its reused token ends the Grant", async () => {
    const { refresh, t1 } = await assertionClient();
    const tokens = [t1];
    for (let i = 0; i < 3; i++) {
      const r = await refresh(tokens.at(-1) ?? "");
      expect(r.status).toBe(200);
      tokens.push(((await r.json()) as Pair).refresh_token);
    }
    expect((await refresh(t1)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  it("given that client's second use of the grace, then it is reuse and ends the Grant", async () => {
    const { refresh, t1 } = await assertionClient();
    expect((await refresh(t1)).status).toBe(200);
    expect((await refresh(t1)).status).toBe(200);
    expect((await refresh(t1)).status).toBe(400);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  it("given an assertion whose claims carry one padding character of two, which the library reads, then the client's reused token ends the Grant (FU-978)", async () => {
    const { refresh, t1 } = await assertionClient(halfPadded);
    for (const status of [200, 200, 400]) expect((await refresh(t1)).status).toBe(status);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  it("given that client revokes its token, then the Grant's end is recorded (FU-978)", async () => {
    const { f, auth, t1 } = await assertionClient(halfPadded);
    expect((await tokenRequest(f, { token: t1, ...(await auth()) })).status).toBe(200);
    expect(await ends(t1)).toEqual(["revoked"]);
  });

  // The header's value is trimmed as text, so every space a header can carry counts, not only a space or a tab.
  const spaces: readonly [string, string, string][] = [
    ["a tab after the scheme", "\t", ""],
    ["several spaces after the scheme", "   ", ""],
    ["a vertical tab before the credentials", " \v", ""],
    ["a form feed before the credentials", " \f", ""],
    ["a no-break space before the credentials", " \u00a0", ""],
    ["a no-break space after the credentials", " ", "\u00a0"],
  ];
  for (const [name, before, after] of spaces) {
    it(`given Basic auth with ${name}, which the library reads, then the client's reused token ends the Grant`, async () => {
      const { f, basic, t1 } = await secretClient("client_secret_basic");
      const headers = { authorization: `${basic(before).authorization}${after}` };
      const refresh = (t: string) => tokenRequest(f, { grant_type: "refresh_token", refresh_token: t }, headers);
      for (const status of [200, 200, 400]) expect((await refresh(t1)).status).toBe(status);
      expect(await ends(t1)).toEqual(["revoked"]);
    });
  }

  it("given Basic auth with a space inside the credentials, which the library refuses, then it names no client and ends nothing (FU-978)", async () => {
    const { f, basic, t1 } = await secretClient("client_secret_basic");
    const [scheme, credentials = ""] = basic().authorization.split(" ");
    const refresh = (authorization: string) => tokenRequest(f, { grant_type: "refresh_token", refresh_token: t1 }, { authorization });
    for (const status of [200, 200]) expect((await refresh(basic().authorization)).status).toBe(status);
    expect((await refresh(`${scheme} ${credentials.slice(0, 8)} ${credentials.slice(8)}`)).status).toBe(400);
    expect(await ends(t1)).toEqual([]);
  });
});
