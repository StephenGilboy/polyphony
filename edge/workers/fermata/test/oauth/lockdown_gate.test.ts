// FER-0009 PR 4 (D-360; acceptance 3, story line 6): while Lockdown is on,
// or can't be read, nothing issues. Fermata's lockdownGate refuses
// /oauth/authorize, /oauth/token, /oauth/register, /oauth/owner-grant and an
// OAuth Sign-in link with 503 and Retry-After before the library or any
// other read: pages get "Sign-ins are paused", API routes {"error":"locked"}.
// The Grants page, a Grants link and the metadata still answer, so anyone
// can see and revoke. Lockdown is set with the raw SQL the panic button
// (PR 5) and lockdown.sh (PR 6) will run.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { LOCKDOWN_RETRY_AFTER_SECONDS, gatedRequest, pausedAs } from "../../src/domain/lockdown/gate.ts";
import { OAUTH_PATHS } from "../../src/domain/oauth/index.ts";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import type { EmailSignInDeps } from "../../src/shell/oauth/sign_in/email.ts";
import { insertSignInLinkRequest } from "../../src/shell/storage/index.ts";
import { TEST_TURNSTILE_TOKEN } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { type KvLike, VISITOR_EMAIL, db, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();

const press = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'web')").run();
const clear = () => db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'web')").run();

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A Fermata whose Grants page mails links for real (a fake siteverify and limiter). */
function setup() {
  const deps: EmailSignInDeps = { verify: async (v) => v.token === TEST_TURNSTILE_TOKEN, now: () => Math.floor(Date.now() / 1000), random };
  return fermataFor({ grants: grantsPage(deps), over: { SIGN_IN_IP_LIMIT: { limit: async () => ({ success: true }) } } });
}

type F = ReturnType<typeof fermataFor>;

const get = (f: F, path: string, cookie?: string) => f.send(new Request(`${f.origin}${path}`, { redirect: "manual", headers: cookie === undefined ? {} : { cookie } }));
const post = (f: F, path: string, body: string, headers: Record<string, string> = {}) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, "cf-connecting-ip": "192.0.2.44", ...headers }, body }));

async function libraryKeys(kv: KvLike): Promise<string[]> {
  return (await kv.list({ prefix: "" })).keys.map((k) => k.name);
}

/** An OAuth Sign-in link minted as the email form does: answers its path and the browser cookie that asked. */
async function oauthLink(f: F, clientId: string): Promise<{ path: string; cookie: string }> {
  const { challenge } = await pkce();
  const authQuery = new URL(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" })).search.slice(1);
  const pages = await pagesFor(f.env);
  if (pages === null) throw new Error("pages unconfigured");
  const token = random();
  const browser = random();
  const stored = await insertSignInLinkRequest(db, { tokenHash: await keyedHash(pages.key, token), email: VISITOR_EMAIL, createdAt: Math.floor(Date.now() / 1000) }, { authQuery, browserHash: await keyedHash(pages.key, browser) });
  if (!stored.ok) throw new Error(stored.error.code);
  return { path: `/oauth/link/${token}`, cookie: `${BROWSER_COOKIE}=${browser}` };
}

async function expectPausedPage(r: Response): Promise<void> {
  expect(r.status).toBe(503);
  expect(r.headers.get("retry-after")).toBe(String(LOCKDOWN_RETRY_AFTER_SECONDS));
  expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect(r.headers.get("location")).toBeNull();
  expect(r.headers.get("set-cookie")).toBeNull();
  expect(await r.text()).toContain("Sign-ins are paused");
}

async function expectLockedJson(r: Response): Promise<void> {
  expect(r.status).toBe(503);
  expect(r.headers.get("retry-after")).toBe(String(LOCKDOWN_RETRY_AFTER_SECONDS));
  expect(await r.json()).toEqual({ error: "locked" });
}

describe("lockdownGate's routes", () => {
  it("gates exactly the routes that issue, and answers the API routes in JSON", () => {
    const routes = ["metadata", "authorize", "token", "register", "link", "grants", "grants_sign_out", "grants_revoke", "grants_owner", "grants_backup", "owner_grant", "not_found"] as const;
    expect(Object.fromEntries(routes.map((r) => [r, gatedRequest(r)]))).toEqual({
      metadata: null,
      authorize: "Authorize",
      token: "Token",
      register: "Register",
      // A link's purpose is known only after its row is read: link.ts asks for an OAuth Sign-in link itself.
      link: null,
      grants: null,
      grants_sign_out: null,
      grants_revoke: null,
      grants_owner: null,
      grants_backup: null,
      owner_grant: "OwnerHoldRelease",
      not_found: null,
    });
    expect((["Authorize", "Token", "Register", "OAuthSignInLink", "OwnerHoldRelease"] as const).map(pausedAs)).toEqual(["page", "json", "json", "page", "page"]);
  });
});

describe("security: given Lockdown is on, nothing issues (acceptance 3)", () => {
  it("then registering a client is 503 locked and nothing is registered", async () => {
    const f = fermataFor();
    await press();
    const r = await f.client.register();
    await expectLockedJson(r.response);
    expect(await libraryKeys(f.kv)).toEqual([]);
  });

  it("then a refresh, and any other token request, is 503 locked and the library never runs", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const before = await libraryKeys(f.kv);
    await press();
    await expectLockedJson(await f.client.refresh(clientId, tokens.refresh_token ?? ""));
    await expectLockedJson(await f.send(new Request(`${f.origin}${OAUTH_PATHS.token}`, { method: "POST" })));
    expect(await libraryKeys(f.kv)).toEqual(before);
    expect((await rows("audit_log")).map((e) => e["event"])).toEqual(["granted"]);
  });

  it("then starting an authorization shows the paused page, and the test sign-in is never asked", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    await press();
    const { challenge } = await pkce();
    await expectPausedPage(await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
    expect((f.signIn as { calls?: unknown[] }).calls ?? []).toEqual([]);
    expect(await rows("audit_log")).toEqual([]);
  });

  it("then an OAuth Sign-in link shows the paused page, opened or approved, and stays unused", async () => {
    const f = fermataFor();
    const link = await oauthLink(f, await registered(f));
    await press();
    await expectPausedPage(await get(f, link.path, link.cookie));
    await expectPausedPage(await post(f, link.path, "page=plain&decision=approve", { cookie: link.cookie }));
    expect((await rows("sign_in_links")).map((l) => l["used_at"])).toEqual([null]);
  });

  it("then a code for a Pending owner grant shows the paused page before anything is read", async () => {
    const f = fermataFor();
    await press();
    await expectPausedPage(await post(f, "/oauth/owner-grant", "code=123456"));
  });

  it("logs each refusal as lockdown_refused with the request it refused, and nothing a client sent", async () => {
    const f = fermataFor();
    await press();
    const { lines } = await captured(async () => {
      await f.client.register();
    });
    expect(lines.join("\n")).toContain('"outcome":"lockdown_refused"');
    expect(lines.join("\n")).toContain('"reason":"Register"');
  });
});

describe("security: given Lockdown can't be read, the gate refuses as if it were on", () => {
  it("then registering and authorizing are refused, and the failure is logged as a problem", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    await db.prepare("DROP TABLE lockdown_events").run();
    const { lines } = await captured(async () => {
      await expectLockedJson((await f.client.register()).response);
      const { challenge } = await pkce();
      await expectPausedPage(await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge }));
    });
    expect(lines.join("\n")).toContain('"outcome":"lockdown_read_failed"');
  });
});

describe("given Lockdown is on, seeing and revoking still work (story line 6)", () => {
  it("then the metadata and the Grants page answer", async () => {
    const f = setup();
    await press();
    expect((await get(f, OAUTH_PATHS.metadata)).status).toBe(200);
    expect((await get(f, "/oauth/grants")).status).toBe(200);
  });

  it("then a Grants link can be asked for and opened", async () => {
    const f = setup();
    await press();
    const asked = await post(f, "/oauth/grants", new URLSearchParams({ email: VISITOR_EMAIL, "cf-turnstile-response": TEST_TURNSTILE_TOKEN }).toString());
    const path = f.mail.sent.at(-1)?.text.match(new RegExp(`${f.origin}(/oauth/link/[A-Za-z0-9_-]{43})`))?.[1] ?? "";
    expect(path).not.toBe("");
    const opened = await post(f, path, "decision=open", { cookie: asked.headers.get("set-cookie")?.split(";")[0] ?? "" });
    expect(opened.status).toBe(303);
  });

  it("then a Grant made before the press can be revoked from the Grants page", async () => {
    const f = setup();
    const clientId = await registered(f);
    await f.client.signInAndRedeem(clientId);
    const g = (await rows("audit_log")).filter((e) => e["event"] === "granted").at(-1);
    const grantId = String(g?.["grant_id"]);
    const subjectId = String(g?.["subject_id"]);
    const p = await pagesFor(f.env);
    if (p === null) throw new Error("pages unconfigured");
    const id = random();
    await db
      .prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at) VALUES (?1, ?2, ?3)")
      .bind(await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, Math.floor(Date.now() / 1000))
      .run();
    await press();
    const r = await post(f, "/oauth/grants/revoke", `grant=${grantId}&confirm=yes`, { cookie: `${GRANTS_COOKIE}=${id}` });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/oauth/grants?revoked=${grantId}`);
    expect((await rows("audit_log")).filter((e) => e["grant_id"] === grantId && e["event"] !== "granted").map((e) => e["event"])).toEqual(["revoked"]);
    expect((await f.kv.list({ prefix: `grant:${subjectId}:${grantId}` })).keys).toEqual([]);
  });
});

describe("given Lockdown was never on, or was cleared", () => {
  it("then registering and signing in work", async () => {
    const f = fermataFor();
    expect((await f.client.register()).clientId).not.toBeNull();
    await press();
    await clear();
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    expect(tokens.access_token).toBeTruthy();
  });
});
