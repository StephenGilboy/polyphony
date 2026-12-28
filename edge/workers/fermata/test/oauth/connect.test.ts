// FER-0026 (D-464): the one screen that connects an app of the Owner's, end
// to end: from a Sign-in link to the token Cadence asks about, on real local
// D1 and KV. One POST carries the approval and the code. It makes the hold
// and checks the code through the functions a later code uses, so the
// wrong-code count, the alerts and Lockdown hold for both.
import { grantableScopes, publicScopes } from "@polyphony/counterpoint";
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it, vi } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_GRANT_COOKIE, ownerGrantHashInput } from "../../src/domain/owner_grant/pending.ts";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { holdPendingOwnerGrant, insertGrantsSession, insertSignInLinkRequest } from "../../src/shell/storage/index.ts";
import { LIVE_COMPONENTS, identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, holdClockPerTest, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const { ownerEmail: OWNER_EMAIL, ownerSubjectId: OWNER } = identityOf("staging");
const AGENTS = "fugue:read fugue:read_private fugue:write repertoire:propose repertoire:read repertoire:shelf tonic:read";
/** The set until FER-0026's PR 2: what a screen opened before its deploy showed. */
const BEFORE = "fugue:read repertoire:propose repertoire:read repertoire:shelf tonic:read";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const SET = "and your agents can read your profile, blog and Lessons, write drafts for your blog, keep notes, and propose Lessons. Your blog asks before anything goes public, and <strong>Fixture Client</strong> shows you the question.";
const VISITORS = "can use what any visitor's app can use here. It can't see or change anything private.";
const CHANGED = "This page has changed. Check it and answer again.";
const CODE_FIELD = 'autocomplete="one-time-code"';
const PUBLIC = (() => {
  const p = publicScopes();
  if (!p.ok) throw new Error("no public scopes");
  return p.value.join(" ");
})();

type F = ReturnType<typeof fermataFor>;
type Link = { readonly path: string; readonly cookie: string; readonly clientId: string; readonly verifier: string; readonly redirectUri: string; readonly query: string };
type Pair = { readonly access_token: string; readonly refresh_token: string; readonly scope: string };

/** Fermata with an authenticator and every Motif live, unless `over` says otherwise. */
const fermata = (over: Record<string, unknown> = {}) => fermataFor({ over: { OWNER_TOTP_SECRET: SECRET, ...over } });
const NO_AUTHENTICATOR = { OWNER_TOTP_SECRET: undefined };
/** The Motifs of the agents' set, each of which has to be live. */
const MOTIFS = ["fugue", "repertoire", "tonic"] as const;
const without = (motif: string) => ({ LIVE_COMPONENTS: JSON.stringify(LIVE_COMPONENTS.staging.filter((c) => c !== `motif-${motif}`)) });

/** D1 that counts the reads of the Owner's authenticator, and fails them when `down`. */
function counting(down = false) {
  const seen = { count: 0 };
  const prepare = (q: string) => {
    if (q.startsWith("SELECT enrolment_id AS id, sealed")) {
      seen.count += 1;
      if (down) throw new Error("d1 down");
    }
    return db.prepare(q);
  };
  return { seen, DB: { prepare, batch: (s: Parameters<typeof db.batch>[0]) => db.batch(s) } };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random32 = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

type Ask = { readonly scope?: string; readonly email?: string; readonly redirectUri?: string; readonly query?: (q: URLSearchParams) => void; readonly client?: Record<string, unknown> };

/** A Sign-in link for claude.ai, or for the app that `ask` describes, as the form makes it. */
async function linkFor(f: F, ask: Ask = {}): Promise<Link> {
  const { verifier, challenge } = await pkce();
  const redirectUri = ask.redirectUri ?? CLAUDE;
  const clientId = await registered(f, { redirect_uris: [redirectUri], ...ask.client });
  const url = new URL(f.client.authorizeUrl({ clientId, redirectUri, challenge, ...(ask.scope === undefined ? {} : { scope: ask.scope }) }));
  ask.query?.(url.searchParams);
  const pages = await pagesFor(f.env);
  if (pages === null) throw new Error("pages unconfigured");
  const [token, browser] = [random32(), random32()];
  const made = await insertSignInLinkRequest(
    db,
    { tokenHash: await keyedHash(pages.key, token), email: ask.email ?? OWNER_EMAIL, createdAt: Math.floor(Date.now() / 1000) },
    { authQuery: url.search.slice(1), browserHash: await keyedHash(pages.key, browser) },
  );
  if (!made.ok) throw new Error(made.error.code);
  return { path: `/oauth/link/${token}`, cookie: `${BROWSER_COOKIE}=${browser}`, clientId, verifier, redirectUri, query: url.search.slice(1) };
}

const open = (f: F, l: Link) => f.send(new Request(`${f.origin}${l.path}`, { headers: { cookie: l.cookie }, redirect: "manual" }));
const post = (f: F, path: string, cookie: string, body: string, headers: Record<string, string> = {}) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie, ...headers }, body }));
const answer = (f: F, l: Link, body: string, headers: Record<string, string> = {}) => post(f, l.path, l.cookie, body, headers);
const enter = (f: F, cookie: string | null, body: string) => {
  if (cookie === null) throw new Error("not held");
  return post(f, "/oauth/owner-grant", cookie, body);
};

async function codeNow(step = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + step);
}
const fieldOf = (page: string, name: string) => new RegExp(`<input type="hidden" name="${name}" value="([^"]*)">`).exec(page)?.[1];
/** A code typed on the screen `page`, with Connect: every field that the page itself holds. */
function typedOn(page: string, code: string, without?: string): string {
  const fields = new URLSearchParams();
  for (const name of ["page", "shown", "request"]) {
    const value = fieldOf(page, name);
    if (value === undefined) throw new Error(`the page names no ${name}`);
    if (name !== without) fields.set(name, value);
  }
  fields.set("code", code);
  fields.set("decision", "approve");
  return fields.toString();
}
/** The screen of a request that waits after a wrong code, and its cookie. */
async function waitingOn(f: F, l: Link, body: string): Promise<{ readonly page: string; readonly cookie: string }> {
  const r = await answer(f, l, body);
  const cookie = heldCookie(r);
  if (cookie === null) throw new Error(`not held: ${r.status}`);
  return { page: await r.text(), cookie };
}
/** An approval as the screen posts it: which screen, the Scopes it showed (the agents' unless `shown` says), and the code. */
const approve = (page: "agents" | "private" | "plain", code?: string, shown: string | null = page === "agents" ? AGENTS : null) =>
  `page=${page}${shown === null ? "" : `&shown=${encodeURIComponent(shown)}`}${code === undefined ? "" : `&code=${code}`}&decision=approve`;
const WRONG = "12";

const sorted = (scope: string) => scope.split(" ").sort().join(" ");
const heldCookie = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith(`${OWNER_GRANT_COOKIE}=`) && !c.includes("Max-Age=0"))?.split(";")[0] ?? null;
const errorOf = (r: Response) => new URL(r.headers.get("location") ?? "https://none.example.test").searchParams.get("error");
const held = async () => (await rows("pending_owner_grants")).map((r) => sorted(String(r["scopes"])));
const events = async () => (await rows("audit_log")).map((r) => r["event"]);
const guesses = async () => (await rows("owner_code_failures")).length;

/** Nothing held, granted or recorded, and the link still works. */
async function expectNothingDone(r: Response): Promise<void> {
  expect(r.headers.get("location")).toBeNull();
  expect(r.headers.getSetCookie()).toEqual([]);
  for (const t of ["pending_owner_grants", "audit_log", "subjects", "owner_code_failures"] as const) expect(await rows(t), t).toEqual([]);
  expect((await rows("sign_in_links")).filter((x) => x["used_at"] !== null)).toEqual([]);
}

async function tokensFrom(f: F, l: Link, r: Response): Promise<Pair> {
  const got = f.client.codeFrom(r);
  if (got === null) throw new Error(`no code: ${r.status}`);
  expect(`${got.location.origin}${got.location.pathname}`).toBe(l.redirectUri);
  const x = await f.client.exchange(l.clientId, got.code, l.verifier, { redirect_uri: l.redirectUri });
  expect(x.status).toBe(200);
  return (await x.json()) as Pair;
}

describe("given the Owner connects claude.ai", () => {
  it("then one screen shows its name, where it returns to, what it can do and a field for the code, with no question and no Scope, and nothing is written", async () => {
    const f = fermata();
    const r = await open(f, await linkFor(f, { scope: PUBLIC }));
    expect(r.status).toBe(200);
    const page = await r.clone().text();
    for (const s of ["Fixture Client", "It returns to <strong>claude.ai</strong>.", SET, CODE_FIELD, ">Connect</button>", ">Cancel</button>"]) expect(page).toContain(s);
    expect(page).not.toMatch(/type="radio"|<code>/);
    await expectNothingDone(r);
  });

  it.each([
    ["the Public Scopes", PUBLIC],
    ["no Scope", undefined],
    ["one of the set", "repertoire:read"],
    ["exactly the set", AGENTS],
  ])("when it asks for %s, then a right code and Connect give it exactly the set, at once and at a refresh", async (_name, scope) => {
    const f = fermata();
    const l = await linkFor(f, { ...(scope === undefined ? {} : { scope }), ...(scope === undefined ? { query: (q) => q.delete("scope") } : {}) });
    const r = await answer(f, l, approve("agents", await codeNow()));
    expect(r.headers.getSetCookie()).toEqual([`${OWNER_GRANT_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`]);
    const tokens = await tokensFrom(f, l, r);
    expect(sorted(tokens.scope)).toBe(AGENTS);
    expect(await events()).toEqual(["owner_grant_requested", "owner_grant_released", "granted"]);
    expect(await guesses()).toBe(0);
    const again = await f.client.refresh(l.clientId, tokens.refresh_token, { scope: PUBLIC });
    expect(sorted(((await again.json()) as Pair).scope)).toBe(AGENTS);
  });

  it("when the code is wrong, then the same screen comes back with the error for the same request, nothing is granted, and a right code there connects it", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const r = await answer(f, l, approve("agents", WRONG));
    expect(r.status).toBe(400);
    const page = await r.clone().text();
    for (const s of ["That code didn&#39;t work.", SET, "It returns to <strong>claude.ai</strong>.", CODE_FIELD, `value="${WRONG}"`, 'action="/oauth/owner-grant"', "waits for 10 minutes", ">Cancel</button>"]) expect(page).toContain(s);
    expect(f.client.codeFrom(r)).toBeNull();
    expect(await held()).toEqual([AGENTS]);
    expect(await events()).toEqual(["owner_grant_requested", "owner_totp_failed"]);
    expect(await guesses()).toBe(1);
    const again = await enter(f, heldCookie(r), typedOn(page, await codeNow()));
    expect(sorted((await tokensFrom(f, l, again)).scope)).toBe(AGENTS);
    expect(await held()).toEqual([AGENTS]);
  });

  it("when it asks for a Private Scope outside the set, then it gets what it asked for, and the screen names each private thing", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: "repertoire:curate tonic:read" });
    const page = await (await open(f, l)).text();
    expect(page).toContain("can read and publish your Lessons, and take them down without asking you first. Connect only apps you trust.");
    expect(page).not.toContain("your agents");
    expect(sorted((await tokensFrom(f, l, await answer(f, l, approve("private", await codeNow(), "repertoire:curate tonic:read")))).scope)).toBe("repertoire:curate tonic:read");
  });

  it.each<[string, Record<string, unknown>]>([
    ...MOTIFS.map((m): [string, Record<string, unknown>] => [`${m} isn't live`, without(m)]),
    ["no authenticator is set up", NO_AUTHENTICATOR],
  ])("while %s, then it gets what any visitor's app gets, with no code", async (_why, over) => {
    const f = fermata(over);
    const l = await linkFor(f, { scope: "echo:read" });
    const page = await (await open(f, l)).text();
    expect(page).toContain(VISITORS);
    expect(page).not.toContain(CODE_FIELD);
    expect((await tokensFrom(f, l, await answer(f, l, approve("plain", undefined, "echo:read")))).scope).toBe("echo:read");
    expect(await held()).toEqual([]);
  });
});

describe("security: given an app that isn't claude.ai by its exact return address, or a request that doesn't name our resource once", () => {
  it.each<[string, Ask]>([
    ["calls itself Claude and returns elsewhere", { redirectUri: TEST_REDIRECT_URI, client: { client_name: "Claude", client_uri: "https://claude.ai" } }],
    ["returns to another path of claude.ai", { redirectUri: "https://claude.ai/api/mcp/auth_callback2" }],
    ["returns to claude.ai with a query", { redirectUri: "https://claude.ai/api/mcp/auth_callback?x=1" }],
    ["returns to another host that starts with claude.ai", { redirectUri: "https://claude.ai.example.test/api/mcp/auth_callback" }],
    ["names no resource, which the library fills in", { query: (q) => q.delete("resource") }],
    ["names our resource twice", { query: (q) => q.append("resource", q.get("resource") ?? "") }],
  ])("when the app %s, then it gets only what it asked for, with no code", async (_name, ask) => {
    const f = fermata();
    const l = await linkFor(f, { scope: "tonic:read", ...ask });
    const page = await (await open(f, l)).text();
    expect(page).toContain(VISITORS);
    expect(page).not.toContain(CODE_FIELD);
    await answer(f, l, approve("plain", undefined, "tonic:read"));
    const [granted] = [...(await f.kv.list({ prefix: "grant:" })).keys];
    const record = JSON.parse(String(await f.kv.get(granted?.name ?? ""))) as { scope: string[] };
    expect(record.scope).toEqual(["tonic:read"]);
    expect(await held()).toEqual([]);
  });

  it("when the app pins exactly the agents' Scopes, then it gets them after a code, and the screen says so in phrases", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: AGENTS, redirectUri: TEST_REDIRECT_URI });
    expect(await (await open(f, l)).text()).toContain("can read your blog's drafts and what readers send you; keep notes; propose Lessons; and write on your blog, and publish there once <strong>Fixture Client</strong> says you agreed. Connect only apps you trust.");
    expect(sorted((await tokensFrom(f, l, await answer(f, l, approve("private", await codeNow(), AGENTS)))).scope)).toBe(AGENTS);
  });
});

describe("given the Owner's Grants page", () => {
  it.each([
    ["claude.ai is connected", {}, "agents", AGENTS, true],
    ["another app is connected with one Scope of the set", { scope: "repertoire:shelf", redirectUri: TEST_REDIRECT_URI }, "private", "repertoire:shelf", false],
  ] as const)("after %s, then it lists the Scopes and says whether the Grant is for agents", async (_name, ask, page, shown, forAgents) => {
    const f = fermata();
    const l = await linkFor(f, ask);
    const scope = (await tokensFrom(f, l, await answer(f, l, approve(page, await codeNow(), shown)))).scope;
    const pages = await pagesFor(f.env);
    if (pages === null) throw new Error("pages unconfigured");
    const id = random32();
    await insertGrantsSession(db, { sessionHash: await keyedHash(pages.key, grantsSessionHashInput(id)), subjectId: OWNER, createdAt: Math.floor(Date.now() / 1000) });
    const list = await (await f.send(new Request(`${f.origin}/oauth/grants`, { headers: { cookie: `${GRANTS_COOKIE}=${id}` } }))).text();
    for (const s of scope.split(" ")) expect(list).toContain(`<code>${s}</code>`);
    expect(list.includes("For your agents: can write drafts for your blog, and publish there once the app says you agreed")).toBe(forAgents);
  });
});

describe("given the Owner presses Cancel", () => {
  it.each(["page=agents&code=&decision=deny", "page=agents&code=123456&decision=deny", "decision=deny"])("with %s, then the app is told no and holds nothing", async (body) => {
    const f = fermata();
    const r = await answer(f, await linkFor(f, { scope: PUBLIC }), body);
    expect(errorOf(r)).toBe("access_denied");
    expect(await held()).toEqual([]);
    expect(await guesses()).toBe(0);
  });

  it("after a wrong code, then the app is told no, the request ends and its cookie with it, no code is counted, and a right code no longer works", async () => {
    const f = fermata();
    const cookie = heldCookie(await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", WRONG)));
    const r = await enter(f, cookie, `page=agents&code=${await codeNow()}&decision=deny`);
    expect(errorOf(r)).toBe("access_denied");
    expect(new URL(r.headers.get("location") ?? "").searchParams.get("state")).toBe("fixture-state");
    expect(r.headers.getSetCookie()).toEqual([`${OWNER_GRANT_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`]);
    expect(await guesses()).toBe(1);
    expect(await events()).toEqual(["owner_grant_requested", "owner_totp_failed", "owner_grant_expired"]);
    expect(f.client.codeFrom(await enter(f, cookie, `code=${await codeNow()}`))).toBeNull();
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
    // It isn't a lockout, and doesn't keep the Owner from starting again.
    expect(heldCookie(await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", WRONG)))).not.toBeNull();
  });
});

describe("given an approval without a code, where one is needed", () => {
  it.each(["", "++", undefined])("(%j), then the same screen says so, nothing is held, counted or mailed, and the same link works with one", async (code) => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const r = await answer(f, l, approve("agents", code));
    expect(r.status).toBe(400);
    const page = await r.clone().text();
    expect(page).toContain('<a href="#code">Enter a code from your authenticator app, or a backup code</a>');
    expect(page).toContain(SET);
    await expectNothingDone(r);
    expect(f.mail.sent).toEqual([]);
    expect(sorted((await tokensFrom(f, l, await answer(f, l, approve("agents", await codeNow())))).scope)).toBe(AGENTS);
  });
});

describe("security: the one POST against what two pages did before (D-34)", () => {
  it.each([["a right", 0], ["a wrong", -5]] as const)("with %s code, then the Owner is mailed once, with the browser that posted, the app and its Scopes, and never that it asked for them", async (_name, step) => {
    const f = fermata();
    await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", await codeNow(step)), { "user-agent": "Mozilla/5.0 Firefox/150.0" });
    expect(f.mail.sent).toHaveLength(1);
    const text = f.mail.sent[0]?.text ?? "";
    expect(text).toContain("From: Firefox");
    expect(text).toContain("claude[.]ai");
    for (const s of AGENTS.split(" ")) expect(text).toContain(s);
    expect(text).not.toContain("echo:read");
    expect(text).not.toMatch(/asked for|asking for/i);
  });

  it("then five wrong codes, the first with the approval, deny the request and lock codes: a new approval with a right code is refused for the hour", async () => {
    const f = fermata();
    const first = await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", WRONG));
    const cookie = heldCookie(first);
    const page = await first.clone().text();
    let last = first;
    for (let i = 0; i < 4; i++) last = await enter(f, cookie, typedOn(page, WRONG));
    expect(last.status).toBe(403);
    expect((await rows("pending_owner_grants")).map((r) => r["end_reason"])).toEqual(["denied"]);
    const locked = await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", await codeNow()));
    expect(locked.status).toBe(429);
    expect(await locked.clone().text()).toContain("Too many codes were wrong in the last hour. Nothing was released.");
    expect(f.client.codeFrom(locked)).toBeNull();
    expect((await rows("audit_log")).filter((x) => x["event"] === "granted")).toEqual([]);
    // Public access needs no code, so it still works.
    const l = await linkFor(f, { scope: "tonic:read", redirectUri: TEST_REDIRECT_URI });
    expect((await tokensFrom(f, l, await answer(f, l, approve("plain", undefined, "tonic:read")))).scope).toBe("tonic:read");
  });

  it("while another request waits, then the code isn't checked, nothing new is held, and the first request still works", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const { page, cookie } = await waitingOn(f, l, approve("agents", WRONG));
    const second = await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", await codeNow()));
    expect(second.status).toBe(409);
    expect(await second.text()).toContain("A request is already waiting");
    expect(await guesses()).toBe(1);
    expect(await held()).toEqual([AGENTS]);
    expect(sorted((await tokensFrom(f, l, await enter(f, cookie, typedOn(page, await codeNow())))).scope)).toBe(AGENTS);
  });

  it("when Lockdown is turned on between the hold and the code, then nothing is released and no code is spent: the same code works once it is off (D-360)", async () => {
    let armed = true;
    const lockdown = (state: "on" | "off") => db.prepare("INSERT INTO lockdown_events (state, via) VALUES (?1, 'web')").bind(state).run();
    const DB = {
      prepare: (q: string) => db.prepare(q),
      async batch(s: Parameters<typeof db.batch>[0]) {
        const done = await db.batch(s);
        if (armed && (await held()).length === 1) {
          armed = false;
          await lockdown("on");
        }
        return done;
      },
    };
    const f = fermata({ DB });
    const code = await codeNow();
    const r = await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", code));
    expect(armed).toBe(false);
    expect(r.status).toBe(503);
    expect(f.client.codeFrom(r)).toBeNull();
    expect((await rows("pending_owner_grants")).map((x) => x["end_reason"])).toEqual([null]);
    expect(await guesses()).toBe(0);
    expect(await events()).toEqual(["owner_grant_requested"]);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
    // A hold made before the press still never makes a Grant after it, so the code is tried on a new one.
    await lockdown("off");
    await db.prepare("UPDATE pending_owner_grants SET ended_at = created_at, end_reason = 'expired'").run();
    const l = await linkFor(f, { scope: PUBLIC });
    expect(sorted((await tokensFrom(f, l, await answer(f, l, approve("agents", code)))).scope)).toBe(AGENTS);
  });

  it("ten minutes after a wrong code, then a right one releases nothing", async () => {
    const f = fermata();
    const { page, cookie } = await waitingOn(f, await linkFor(f, { scope: PUBLIC }), approve("agents", WRONG));
    vi.setSystemTime(Date.now() + 601_000);
    const r = await enter(f, cookie, typedOn(page, await codeNow()));
    expect(r.status).toBe(410);
    expect(await events()).toEqual(["owner_grant_requested", "owner_totp_failed", "owner_grant_expired"]);
  });

  it("pressed twice at once with a right code, then one connects and the other finds the link used", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const body = approve("agents", await codeNow());
    const both = await Promise.all([answer(f, l, body), answer(f, l, body)]);
    expect(both.map((r) => r.status).sort()).toEqual([302, 410]);
    expect(await held()).toEqual([AGENTS]);
  });

  it("with a code that was used already, then the next app isn't connected by it", async () => {
    const f = fermata();
    const code = await codeNow();
    expect((await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", code))).status).toBe(302);
    expect((await answer(f, await linkFor(f, { scope: PUBLIC }), approve("agents", code))).status).toBe(400);
  });

  it.each(MOTIFS)("when %s stops being live between a wrong code and a right one (D-379), then nothing is released", async (gone) => {
    const { page, cookie } = await waitingOn(fermata(), await linkFor(fermata(), { scope: PUBLIC }), approve("agents", WRONG));
    const f = fermata(without(gone));
    expect(f.client.codeFrom(await enter(f, cookie, typedOn(page, await codeNow())))).toBeNull();
    expect((await rows("audit_log")).filter((x) => x["event"] === "granted")).toEqual([]);
  });
});

describe("security: given a Visitor", () => {
  it("then the page is the one it was, and the Owner's form posted anyway gives nothing", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC, email: VISITOR_EMAIL });
    const page = await (await open(f, l)).text();
    for (const s of ["Approve access", "this app can use:", "<li><code>tonic:read</code></li>", ">Approve</button>", ">Deny</button>"]) expect(page).toContain(s);
    expect(page).not.toMatch(/your agents|one-time-code|Connect/);
    const r = await answer(f, l, approve("agents", await codeNow()));
    expect(r.status).toBe(409);
    await expectNothingDone(r);
    expect(sorted((await tokensFrom(f, l, await answer(f, l, approve("plain")))).scope)).not.toContain("repertoire:propose");
  });
});

describe("security: given a code typed on a waiting screen that isn't the one of the request that waits", () => {
  const SHELF = { scope: "repertoire:shelf", redirectUri: TEST_REDIRECT_URI };
  const grants = async (f: F) => (await f.kv.list({ prefix: "grant:" })).keys;

  /** Nothing given and no code spent: the waiting request's own screen, to be answered again. */
  async function expectAskedAgain(f: F, r: Response, app: string): Promise<string> {
    expect(r.status).toBe(409);
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.getSetCookie()).toEqual([]);
    const page = await r.text();
    for (const s of [CHANGED, app, CODE_FIELD, 'action="/oauth/owner-grant"']) expect(page).toContain(s);
    expect(await grants(f)).toEqual([]);
    expect((await rows("pending_owner_grants")).at(-1)?.["end_reason"]).toBeNull();
    return page;
  }

  it.each<[string, Ask, string, string]>([
    ["asked for less", {}, approve("agents", WRONG), SET],
    ["asked for the same Scopes", { ...SHELF, client: { client_name: "Second Client" } }, approve("private", WRONG, "repertoire:shelf"), '<h2 id="client">Second Client</h2>'],
  ])("when an older tab's app %s and ran out, then a right code there gives neither app anything, and the same code works on the newer screen", async (_name, ask, approval, says) => {
    const f = fermata();
    const old = await waitingOn(f, await linkFor(f, SHELF), approve("private", WRONG, "repertoire:shelf"));
    vi.setSystemTime(Date.now() + 601_000);
    const l = await linkFor(f, ask);
    const { cookie } = await waitingOn(f, l, approval);
    const counted = await guesses();
    const code = await codeNow();
    const page = await expectAskedAgain(f, await enter(f, cookie, typedOn(old.page, code)), says);
    expect(await guesses()).toBe(counted);
    expect((await tokensFrom(f, l, await enter(f, cookie, typedOn(page, code)))).scope.split(" ")).toContain("repertoire:shelf");
  });

  it.each(["page", "shown", "request"])("when the form names no %s, or another one, or it twice, then nothing is given and no code is spent", async (name) => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const { page, cookie } = await waitingOn(f, l, approve("agents", WRONG));
    const code = await codeNow();
    const right = typedOn(page, code);
    const other = new URLSearchParams(right);
    other.set(name, name === "page" ? "private" : name === "shown" ? BEFORE : "0".repeat(64));
    for (const body of [typedOn(page, code, name), other.toString(), `${right}&${name}=${encodeURIComponent(fieldOf(page, name) ?? "")}`, `code=${code}`]) {
      await expectAskedAgain(f, await enter(f, cookie, body), SET);
      expect(await guesses()).toBe(1);
    }
    expect(sorted((await tokensFrom(f, l, await enter(f, cookie, right))).scope)).toBe(AGENTS);
  });

  it("then Cancel there still ends the request that waits, and gives nothing", async () => {
    const f = fermata();
    const { cookie } = await waitingOn(f, await linkFor(f, { scope: PUBLIC }), approve("agents", WRONG));
    expect(errorOf(await enter(f, cookie, "decision=deny"))).toBe("access_denied");
    expect(await grants(f)).toEqual([]);
  });

  it("then the page's mark of its request is neither the cookie nor what is stored", async () => {
    const f = fermata();
    const { page, cookie } = await waitingOn(f, await linkFor(f, { scope: PUBLIC }), approve("agents", WRONG));
    expect(fieldOf(page, "request")).toMatch(/^[0-9a-f]{64}$/);
    expect(page).not.toContain(cookie.split("=")[1]);
    expect(page).not.toContain(String((await rows("pending_owner_grants"))[0]?.["cookie_hash"]));
  });

  it("with every Scope there is, then its form still fits", async () => {
    const f = fermata();
    const every = grantableScopes(OWNER, OWNER);
    if (!every.ok) throw new Error("no Scopes");
    const all = every.value.join(" ");
    const l = await linkFor(f, { scope: all, redirectUri: TEST_REDIRECT_URI });
    const first = await (await open(f, l)).text();
    const { page, cookie } = await waitingOn(f, l, approve("private", WRONG, fieldOf(first, "shown") ?? null));
    expect(f.client.codeFrom(await enter(f, cookie, typedOn(page, await codeNow())))).not.toBeNull();
  });
});

describe("security: given a form the page can't have sent", () => {
  it.each([
    "page=agents&code=123456&code=123456&decision=approve",
    "page=agents&shown=tonic%3Aread&shown=tonic%3Aread&code=123456&decision=approve",
    "page=agents&page=plain&code=123456&decision=approve",
    "page=question&agents=yes&decision=approve",
    "page=other&code=123456&decision=approve",
    "page=agents&code=123456&decision=approve&decision=deny",
  ])("%s, then nothing is granted and the link isn't spent", async (body) => {
    const f = fermata();
    const r = await answer(f, await linkFor(f, { scope: PUBLIC }), body);
    expect(r.status).toBe(404);
    await expectNothingDone(r);
  });

  it("with Scopes, a client and a return address of its own added, then only the request the link keeps counts", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const r = await answer(f, l, `${approve("agents", await codeNow())}&scope=repertoire%3Acurate&scopes=repertoire%3Acurate&client_id=x&redirect_uri=https%3A%2F%2Fexample.test`);
    expect(sorted((await tokensFrom(f, l, r)).scope)).toBe(AGENTS);
  });
});

describe("security: given an approval from a screen that isn't the screen any more", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["the authenticator is gone", NO_AUTHENTICATOR, VISITORS],
    ...MOTIFS.map((m): [string, Record<string, unknown>, string] => [`${m} stopped being live`, without(m), VISITORS]),
  ])("for the set, when %s, then the screen comes back as it is now and nothing is done", async (_why, over, says) => {
    const l = await linkFor(fermata(), { scope: "echo:read" });
    const r = await answer(fermata(over), l, approve("agents", await codeNow()));
    expect(r.status).toBe(409);
    const page = await r.clone().text();
    expect(page).toContain(CHANGED);
    expect(page).toContain(says);
    await expectNothingDone(r);
  });

  it.each([
    ["for Public Scopes only", approve("plain", undefined, "repertoire:read")],
    ["for Private Scopes it asked for", approve("private", "123456", AGENTS)],
    ["that doesn't say which", "code=123456&decision=approve"],
  ])("%s, when it is the set's now, then the set's screen comes back, and the same link works", async (_name, body) => {
    const f = fermata();
    const l = await linkFor(f, { scope: "repertoire:read" });
    const r = await answer(f, l, body);
    expect(r.status).toBe(409);
    const page = await r.clone().text();
    expect(page).toContain(CHANGED);
    expect(page).toContain(SET);
    await expectNothingDone(r);
    expect(f.client.codeFrom(await answer(f, l, approve("agents", await codeNow())))).not.toBeNull();
  });

  // The set grew with a deploy (FER-0026, PR 2): a screen opened before it showed less than Connect would give now.
  it.each([
    ["a screen of the set before it grew", approve("agents", "CODE", BEFORE)],
    ["that screen's form as it was then, which didn't say what it showed", approve("agents", "CODE", null)],
    ["a screen of a larger set", approve("agents", "CODE", `${AGENTS} repertoire:curate`)],
    ["a screen that showed nothing", approve("agents", "CODE", "")],
  ])("from %s, with a right code, then today's screen comes back, no code is spent and nothing is given; answered again, the same link and code connect", async (_name, body) => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const code = await codeNow();
    const r = await answer(f, l, body.replace("CODE", code));
    expect(r.status).toBe(409);
    const page = await r.clone().text();
    expect(page).toContain(CHANGED);
    expect(page).toContain(SET);
    await expectNothingDone(r);
    expect(f.mail.sent).toEqual([]);
    expect(sorted((await tokensFrom(f, l, await answer(f, l, approve("agents", code)))).scope)).toBe(AGENTS);
  });

  it("for what another app asked for, when the screen showed other Scopes, then its screen comes back and nothing is done", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: "fugue:write tonic:write", redirectUri: TEST_REDIRECT_URI });
    const r = await answer(f, l, approve("private", await codeNow(), "tonic:write"));
    expect(r.status).toBe(409);
    await expectNothingDone(r);
  });

  it("for a request held before the set grew, then its own screen says what it was held with, and a right code there gives exactly that", async () => {
    const f = fermata();
    const l = await linkFor(f, { scope: PUBLIC });
    const pages = await pagesFor(f.env);
    if (pages === null) throw new Error("pages unconfigured");
    const value = random32();
    const made = await holdPendingOwnerGrant(
      db,
      {
        cookieHash: await keyedHash(pages.key, ownerGrantHashInput(value)),
        ownerSubject: OWNER,
        authQuery: l.query,
        clientId: l.clientId,
        clientName: "Fixture Client",
        redirectHost: "claude.ai",
        scopes: BEFORE,
        createdAt: Math.floor(Date.now() / 1000),
        lockdownMark: 0,
      },
      600,
    );
    expect(made.ok && made.value.held).toBe(true);
    const cookie = `${OWNER_GRANT_COOKIE}=${value}`;
    const page = await (await enter(f, cookie, `code=${WRONG}`)).text();
    expect(page).toContain(`name="shown" value="${BEFORE}"`);
    expect(page).toContain("can keep notes and propose Lessons. Connect only apps you trust.");
    expect(sorted((await tokensFrom(f, l, await enter(f, cookie, typedOn(page, await codeNow())))).scope)).toBe(BEFORE);
  });

  it("for a Private Scope, when no authenticator is set up any more, then the app is refused and nothing is held", async () => {
    const l = await linkFor(fermata(), { scope: "fugue:write" });
    const r = await answer(fermata(NO_AUTHENTICATOR), l, approve("private", "123456", "fugue:write"));
    expect(errorOf(r)).toBe("access_denied");
    expect(await held()).toEqual([]);
  });
});

describe("security: given the authenticator can't be read, for claude.ai asking for Public Scopes only", () => {
  it("then opening and answering say to try again, and never show it as any visitor's app", async () => {
    const f = fermata({ DB: counting(true).DB });
    const l = await linkFor(f, { scope: PUBLIC });
    for (const r of [await open(f, l), await answer(f, l, approve("agents", await codeNow())), await answer(f, l, approve("plain"))]) {
      expect(r.status).toBe(503);
      await expectNothingDone(r);
    }
  });

  it("then it is never read for a Visitor, nor for another app that asks for Public Scopes", async () => {
    const { seen, DB } = counting(true);
    const f = fermata({ DB });
    for (const [ask, shown] of [[{ email: VISITOR_EMAIL }, null], [{ redirectUri: TEST_REDIRECT_URI }, PUBLIC]] as const) {
      const l = await linkFor(f, { scope: PUBLIC, ...ask });
      expect((await open(f, l)).status).toBe(200);
      expect(f.client.codeFrom(await answer(f, l, approve("plain", undefined, shown)))).not.toBeNull();
    }
    expect(seen.count).toBe(0);
  });

  it("then a right code reads it once", async () => {
    const { seen, DB } = counting();
    const f = fermata({ DB });
    const l = await linkFor(f, { scope: PUBLIC });
    expect((await answer(f, l, approve("agents", await codeNow()))).status).toBe(302);
    expect(seen.count).toBe(1);
  });
});
