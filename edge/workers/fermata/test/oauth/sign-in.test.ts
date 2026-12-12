// FER-0003 PR 3 (acceptance 1; security 1, 3, 4, 6, 9 and 10 for the form;
// D-267, D-268): the email sign-in's form at /oauth/authorize in the Workers
// runtime, against real local D1 and KV, with a fake siteverify and a fake
// Rate Limiting binding. The mail itself (PR 4) is test/oauth/mail.test.ts.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { CSP, TURNSTILE_CSP } from "../../src/domain/pages/headers.ts";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { type EmailSignInDeps, emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { SITEVERIFY_URL, siteverifyWith } from "../../src/shell/oauth/sign_in/siteverify.ts";
import { PRODUCTION_SECRET, SIGN_IN_LIMIT, TEST_SECRET, identityOf, TEST_SITEKEY, TEST_TURNSTILE_TOKEN } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { db } from "../storage/fixtures.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();

type Verified = Parameters<EmailSignInDeps["verify"]>[0];

/** A siteverify that passes only the dummy token, recording what it was asked. */
function fakeVerify(pass = (v: Verified) => v.token === TEST_TURNSTILE_TOKEN) {
  const calls: Verified[] = [];
  return { calls, verify: async (v: Verified) => (calls.push(v), pass(v)) };
}

/** A Rate Limiting binding that allows `max` calls per key. */
function fakeLimiter(max: number) {
  const seen = new Map<string, number>();
  return {
    seen,
    async limit({ key }: { key: string }) {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { success: n <= max };
    },
  };
}

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function setup(o: { ipMax?: number; pass?: (v: Verified) => boolean; over?: Record<string, unknown>; now?: () => number } = {}) {
  const v = fakeVerify(o.pass);
  const limiter = fakeLimiter(o.ipMax ?? 100);
  const f = fermataFor({ signIn: emailSignIn({ verify: v.verify, now: o.now ?? (() => Math.floor(Date.now() / 1000)), random }), over: { SIGN_IN_IP_LIMIT: limiter, ...o.over } });
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const url = f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" });
  return { f, v, limiter, url };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const post = (s: Setup, body: Record<string, string>, h: Record<string, string> = {}) =>
  s.f.send(
    new Request(s.url, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: s.f.origin, "cf-connecting-ip": "192.0.2.44", ...h },
      body: new URLSearchParams(body).toString(),
    }),
  );
const send = (s: Setup, email = VISITOR_EMAIL, h: Record<string, string> = {}) => post(s, { email, "cf-turnstile-response": TEST_TURNSTILE_TOKEN }, h);

describe("given a client starts an authorization (acceptance 1)", () => {
  it("then /oauth/authorize shows Turnstile and an email field, says how long a link lasts, links the privacy note, and lets only Turnstile's origin in", async () => {
    const s = await setup();
    const r = await s.f.send(new Request(s.url, { redirect: "manual" }));
    expect(r.status).toBe(200);
    const page = await r.text();
    expect(page).toContain(`data-sitekey="${TEST_SITEKEY}"`);
    expect(page).toContain('data-action="sign-in"');
    expect(page).toContain('<input id="email" name="email" type="email" autocomplete="email"');
    expect(page).toContain("7 minutes");
    expect(page).toContain('href="https://example.test/privacy"');
    expect(r.headers.get("content-security-policy")).toBe(TURNSTILE_CSP);
    expect(await rows("sign_in_links")).toEqual([]);
  });
});

describe("given a Turnstile pass and an email (acceptance 2, up to the mail)", () => {
  it("then one link is stored for the normalised address with the authorization and this browser's cookie hash, and the page says to check the inbox", async () => {
    const s = await setup();
    const r = await send(s, "Visitor@Example.test");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Check your inbox");
    // D-267: the check-inbox page has no form, so it keeps the plain CSP.
    expect(r.headers.get("content-security-policy")).toBe(CSP);
    expect(r.headers.get("set-cookie")).toMatch(new RegExp(`^${BROWSER_COOKIE}=[A-Za-z0-9_-]{43}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/$`));
    const links = await rows("sign_in_links");
    expect(links).toHaveLength(1);
    expect(links[0]?.["email"]).toBe(VISITOR_EMAIL);
    expect(await rows("sign_in_link_requests")).toHaveLength(1);
    expect(s.v.calls).toEqual([expect.objectContaining({ secret: TEST_SECRET, token: TEST_TURNSTILE_TOKEN, ip: "192.0.2.44", check: { kind: "test-pair" } })]);
  });

  it("then a browser that already asked keeps its cookie, so its earlier link still works there", async () => {
    const s = await setup();
    const first = (await send(s)).headers.get("set-cookie")?.split(";")[0] ?? "";
    const second = await send(s, VISITOR_EMAIL, { cookie: first });
    // The same value, renewed with a fresh Max-Age (the whole lifetime again).
    expect(second.headers.get("set-cookie")).toBe(`${first}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/`);
  });
});

describe("security: given a Turnstile token that is missing, rejected, too long or doubled (security 1)", () => {
  it("then nothing is stored, siteverify is never asked for a malformed one, and the form answers as a failed check with the email kept", async () => {
    const s = await setup();
    const bodies = [
      { email: VISITOR_EMAIL },
      { email: VISITOR_EMAIL, "cf-turnstile-response": "spent-or-other-host" },
      { email: VISITOR_EMAIL, "cf-turnstile-response": "x".repeat(2049) },
    ];
    for (const b of bodies) {
      const r = await post(s, b);
      expect(r.status).toBe(400);
      const page = await r.text();
      expect(page).toContain("Confirm you&#39;re a person");
      expect(page).toContain(`value="${VISITOR_EMAIL}"`);
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect(s.v.calls.map((c) => c.token)).toEqual(["spent-or-other-host"]);
    expect(await rows("sign_in_links")).toEqual([]);
  });

  it("then siteverify that fails or times out is a failed check (fail closed)", async () => {
    const s = await setup({ pass: () => false });
    expect((await send(s)).status).toBe(400);
    expect(await rows("sign_in_links")).toEqual([]);
  });
});

describe("security: given many requests (security 4, D-268)", () => {
  it("then past the per-email limit, even at once, no more links are made and the page, status and cookie answer the same", async () => {
    const s = await setup();
    const answers = await Promise.all(Array.from({ length: SIGN_IN_LIMIT.count + 3 }, () => send(s)));
    const texts = await Promise.all(answers.map((a) => a.text()));
    expect(new Set(answers.map((a) => a.status))).toEqual(new Set([200]));
    expect(new Set(texts.map((t) => t.replace(/fermata-sign-in=[^;"]*/, "")))).toHaveProperty("size", 1);
    expect(await rows("sign_in_links")).toHaveLength(SIGN_IN_LIMIT.count);
  });

  it("then past the grouped-IP limit, across many emails, nothing more is stored and the answer is the same; the IP is never the key", async () => {
    const s = await setup({ ipMax: 2 });
    const statuses = [];
    // The two addresses on staging's allowlist (PR 4), one link each per request, so only the IP limit decides.
    const owner = identityOf("staging").ownerEmail;
    for (const [email, ip] of [[VISITOR_EMAIL, "192.0.2.1"], [owner, "192.0.2.77"], [VISITOR_EMAIL, "192.0.2.200"], [owner, "192.0.2.9"]] as const) statuses.push((await send(s, email, { "cf-connecting-ip": ip })).status);
    expect(statuses).toEqual([200, 200, 200, 200]);
    expect(await rows("sign_in_links")).toHaveLength(2);
    expect([...s.limiter.seen.keys()]).toHaveLength(1);
    expect([...s.limiter.seen.keys()][0]).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("security: given every outcome after Turnstile passes (security 3, 4)", () => {
  it("then made, over the per-email limit, over the IP limit and a failed store answer the same status, page and cookie", async () => {
    // One flow, so the page's form action is the same: two made (the limit), one store failure between, then each limit in turn.
    let broken = false;
    const flaky = { prepare: (q: string) => db.prepare(q), batch: (s: Parameters<typeof db.batch>[0]) => (broken ? Promise.reject(new Error("D1 unavailable")) : db.batch(s)) };
    const s = await setup({ ipMax: SIGN_IN_LIMIT.count + 2, over: { DB: flaky } });
    const browser = `${BROWSER_COOKIE}=${random()}`;
    const ask = async (email: string) => {
      const r = await send(s, email, { cookie: browser });
      return { status: r.status, cookie: r.headers.get("set-cookie"), body: await r.text() };
    };
    const { result, lines } = await captured(async () => {
      const made = await ask(VISITOR_EMAIL);
      broken = true;
      const failed = await ask(identityOf("staging").ownerEmail);
      broken = false;
      await ask(VISITOR_EMAIL);
      const emailLimited = await ask(VISITOR_EMAIL);
      const ipLimited = await ask(VISITOR_EMAIL);
      return [made, failed, emailLimited, ipLimited];
    });
    const [made, ...others] = result;
    expect(made?.status).toBe(200);
    expect(made?.cookie).toMatch(new RegExp(`^${browser}; Max-Age=`));
    for (const o of others) expect(o).toEqual(made);
    const log = lines.join("\n");
    for (const outcome of ["sign_in_store_failed", "sign_in_email_limited", "sign_in_ip_limited"]) expect(log).toContain(outcome);
    expect(await rows("sign_in_links")).toHaveLength(SIGN_IN_LIMIT.count);
  });
});

describe("given the per-email window (D-268)", () => {
  it("then a link made one second inside the window still counts, and one made exactly a window ago no longer does", async () => {
    let now = 1_800_000_000;
    const s = await setup({ now: () => now });
    for (let i = 0; i < SIGN_IN_LIMIT.count; i++) await send(s);
    now += SIGN_IN_LIMIT.window_seconds - 1;
    await send(s);
    expect(await rows("sign_in_links")).toHaveLength(SIGN_IN_LIMIT.count);
    now += 1;
    await send(s);
    expect(await rows("sign_in_links")).toHaveLength(SIGN_IN_LIMIT.count + 1);
  });
});

describe("security: given a form over 4 KiB (security 1)", () => {
  it("then it is read as no form: nothing reaches siteverify and nothing is stored", async () => {
    const s = await setup();
    const r = await post(s, { email: VISITOR_EMAIL, "cf-turnstile-response": TEST_TURNSTILE_TOKEN, pad: "x".repeat(4096) });
    expect(r.status).toBe(400);
    expect(s.v.calls).toEqual([]);
    expect(await rows("sign_in_links")).toEqual([]);
  });
});

describe("security: given a known and an unknown email (security 3)", () => {
  it("then the page and status are the same", async () => {
    const s = await setup();
    const a = await send(s, "owner@example.test");
    const b = await send(s, "nobody@example.test");
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await a.text()).toBe(await b.text());
  });
});

describe("security: given the form posted from another origin (security 6)", () => {
  it("then it is refused as cross-site and nothing is checked or stored", async () => {
    const s = await setup();
    const r = await send(s, VISITOR_EMAIL, { origin: "https://attacker.example.test" });
    expect(r.status).toBe(403);
    expect(s.v.calls).toEqual([]);
    expect(await rows("sign_in_links")).toEqual([]);
  });
});

describe("security: given any path through the form (security 9)", () => {
  it("then no email, token, cookie or IP appears in a log line", async () => {
    const s = await setup({ ipMax: 1 });
    const { lines } = await captured(async () => {
      await post(s, { email: "logged@example.test" });
      await send(s, "logged@example.test");
      await send(s, "logged@example.test");
      await send(s, "logged@example.test", { origin: "https://attacker.example.test" });
    });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toMatch(/logged|example\.test|DUMMY|192\.0\.2|fermata-sign-in=/);
  });
});

describe("given the sign-in settings are missing or wrong (D-267)", () => {
  it.each([
    ["TURNSTILE_SECRET", undefined],
    ["FERMATA_SIGN_IN_LIMITS", undefined],
    ["SIGN_IN_IP_LIMIT", undefined],
    ["TURNSTILE_SECRET", PRODUCTION_SECRET],
    ["FERMATA_SIGN_IN_LIMITS", JSON.stringify({ per_email: { count: 0, window_seconds: 600 } })],
  ])("then with %s missing or wrong the form answers 503 and names it in the log, never a value", async (name, value) => {
    const s = await setup({ over: { [name]: value } });
    const { result, lines } = await captured(async () => s.f.send(new Request(s.url, { redirect: "manual" })));
    expect(result.status).toBe(503);
    expect(lines.join("\n")).toContain(name);
    expect(lines.join("\n")).not.toContain(TEST_SECRET);
  });
});

describe("security: given siteverify itself (D-267)", () => {
  const input = { secret: TEST_SECRET, token: TEST_TURNSTILE_TOKEN, ip: "192.0.2.44", idempotencyKey: "00000000-0000-4000-8000-000000000001", check: { kind: "test-pair" as const } };
  it("then it posts the secret, token, IP and idempotency key to Cloudflare's siteverify, and passes only a passing answer", async () => {
    const seen: Request[] = [];
    const pass = siteverifyWith(async (r) => (seen.push(r), Response.json({ success: true, hostname: "example.com" })));
    expect(await pass(input)).toBe(true);
    expect(seen[0]?.url).toBe(SITEVERIFY_URL);
    expect(seen[0]?.method).toBe("POST");
    const body = new URLSearchParams(await seen[0]?.text());
    expect(Object.fromEntries(body)).toEqual({ secret: TEST_SECRET, response: TEST_TURNSTILE_TOKEN, idempotency_key: input.idempotencyKey, remoteip: "192.0.2.44" });
  });

  it("then a non-2xx, a redirect, an answer that isn't JSON, a network error or a timeout fails closed", async () => {
    const answers: (() => Promise<Response>)[] = [
      async () => Response.json({ success: true, hostname: "example.com" }, { status: 500 }),
      async () => new Response(null, { status: 302, headers: { location: "https://example.test/" } }),
      async () => new Response("<html>", { status: 200 }),
      async () => Promise.reject(new TypeError("network")),
      async () => Promise.reject(new DOMException("timed out", "TimeoutError")),
    ];
    for (const a of answers) expect(await siteverifyWith(a)(input)).toBe(false);
  });
});
