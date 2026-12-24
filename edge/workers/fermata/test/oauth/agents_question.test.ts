// FER-0017 PR 3: the consent page asks the Owner whether any agent will use
// the app, and the answer decides what is held. The form names an answer and
// the page it came from, never a Scope, and nothing is spent until both fit
// the page as it is now. From a Sign-in link to the token Cadence asks about,
// on real local D1 and KV.
import { publicScopes } from "@polyphony/counterpoint";
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { insertGrantsSession, insertSignInLinkRequest } from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, holdClockPerTest, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const AGENTS = "repertoire:propose repertoire:read repertoire:shelf";
const QUESTION = "Will any of your agents use this app?";
const NO_ANSWER = "Say if any of your agents will use this app";
const CHANGED = "This page has changed. Check it and answer again.";
const PUBLIC = (() => {
  const p = publicScopes();
  if (!p.ok) throw new Error("no public scopes");
  return p.value.join(" ");
})();

type F = ReturnType<typeof fermataFor>;
type Link = { readonly path: string; readonly cookie: string; readonly clientId: string; readonly verifier: string };
type Pair = { readonly access_token: string; readonly refresh_token: string; readonly scope: string };

/** Fermata with an authenticator and Repertoire live, unless `over` says otherwise. */
const fermata = (over: Record<string, unknown> = {}) => fermataFor({ over: { OWNER_TOTP_SECRET: SECRET, ...over } });
const NO_AUTHENTICATOR = { OWNER_TOTP_SECRET: undefined };
const NO_REPERTOIRE = { LIVE_COMPONENTS: JSON.stringify(["overture", "fermata", "cadence", "motif-echo", "motif-fugue", "motif-tonic"]) };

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

/** A Sign-in link for an app that asked for `scope` (none when undefined), as the form makes it. */
async function linkFor(f: F, scope: string | undefined, email = OWNER_EMAIL): Promise<Link> {
  const { verifier, challenge } = await pkce();
  const clientId = await registered(f);
  const url = new URL(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, ...(scope === undefined ? {} : { scope }) }));
  if (scope === undefined) url.searchParams.delete("scope");
  const pages = await pagesFor(f.env);
  if (pages === null) throw new Error("pages unconfigured");
  const [token, browser] = [random32(), random32()];
  const made = await insertSignInLinkRequest(
    db,
    { tokenHash: await keyedHash(pages.key, token), email, createdAt: Math.floor(Date.now() / 1000) },
    { authQuery: url.search.slice(1), browserHash: await keyedHash(pages.key, browser) },
  );
  if (!made.ok) throw new Error(made.error.code);
  return { path: `/oauth/link/${token}`, cookie: `${BROWSER_COOKIE}=${browser}`, clientId, verifier };
}

const open = (f: F, l: Link) => f.send(new Request(`${f.origin}${l.path}`, { headers: { cookie: l.cookie }, redirect: "manual" }));
const post = (f: F, path: string, cookie: string, body: string) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body }));
const answer = (f: F, l: Link, body: string) => post(f, l.path, l.cookie, body);
const YES = "page=question&agents=yes&decision=approve";
const ONLY_ME = "page=question&agents=no&decision=approve";
const PLAIN = "page=plain&decision=approve";

const sorted = (scope: string) => scope.split(" ").sort().join(" ");
const heldCookie = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith(`${OWNER_GRANT_COOKIE}=`))?.split(";")[0] ?? null;
const errorOf = (r: Response) => new URL(r.headers.get("location") ?? "https://none.example.test").searchParams.get("error");
const held = async () => (await rows("pending_owner_grants")).map((r) => sorted(String(r["scopes"])));

/** Nothing held, granted or recorded, and the link still works. */
async function expectNothingDone(r: Response): Promise<void> {
  expect(r.headers.get("location")).toBeNull();
  expect(heldCookie(r)).toBeNull();
  for (const t of ["pending_owner_grants", "audit_log", "subjects"] as const) expect(await rows(t), t).toEqual([]);
  expect((await rows("sign_in_links")).filter((x) => x["used_at"] !== null)).toEqual([]);
}

async function release(f: F, cookie: string | null): Promise<Response> {
  const bytes = decodeOwnerTotpSecret(SECRET);
  if (bytes === null || cookie === null) throw new Error("not held");
  return post(f, "/oauth/owner-grant", cookie, `code=${await codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000))}`);
}

async function tokensFrom(f: F, l: Link, r: Response): Promise<Pair> {
  const got = f.client.codeFrom(r);
  if (got === null) throw new Error(`no code: ${r.status}`);
  const x = await f.client.exchange(l.clientId, got.code, l.verifier);
  expect(x.status).toBe(200);
  return (await x.json()) as Pair;
}

describe("given the Owner opens a link for an app that asked for Public Scopes only", () => {
  it("then the page asks whether any agent will use it, with no answer selected, and nothing is spent", async () => {
    const f = fermata();
    const r = await open(f, await linkFor(f, PUBLIC));
    expect(r.status).toBe(200);
    const page = await r.clone().text();
    expect(page).toContain(QUESTION);
    expect(page).not.toMatch(/<input[^>]*\schecked/);
    await expectNothingDone(r);
  });
});

describe("given the Owner answers yes", () => {
  it.each([
    ["the Public Scopes", PUBLIC],
    ["no Scope", undefined],
    ["one of the three", "repertoire:read"],
    ["the three and curate", `${AGENTS} repertoire:curate`],
    ["another Motif's private Scope", "fugue:write"],
  ])("for an app that asked for %s, then exactly the three are held, and the code releases them", async (_name, scope) => {
    const f = fermata();
    const l = await linkFor(f, scope);
    const waiting = await answer(f, l, YES);
    expect(await held()).toEqual([AGENTS]);
    const tokens = await tokensFrom(f, l, await release(f, heldCookie(waiting)));
    expect(sorted(tokens.scope)).toBe(AGENTS);
    const again = await f.client.refresh(l.clientId, tokens.refresh_token, { scope: PUBLIC });
    expect(sorted(((await again.json()) as Pair).scope)).toBe(AGENTS);
  });

  it("then the mail about the wait names the three and never says that the app asked for them", async () => {
    const f = fermata();
    await answer(f, await linkFor(f, PUBLIC), YES);
    const text = f.mail.sent.map((m) => m.text).join("\n");
    for (const s of AGENTS.split(" ")) expect(text).toContain(s);
    expect(text).not.toContain("tonic:read");
    expect(text).not.toMatch(/asked for|asking for/i);
  });
});

describe("given the Owner's Grants page", () => {
  it.each([
    ["an answer of yes", YES, AGENTS, true],
    ["only me, for one Scope of the three", ONLY_ME, "repertoire:read", false],
  ])("after %s, then it says whether the Grant is for agents, from what it holds", async (_name, body, scopes, forAgents) => {
    const f = fermata();
    const l = await linkFor(f, "repertoire:read");
    const r = await answer(f, l, body);
    await tokensFrom(f, l, forAgents ? await release(f, heldCookie(r)) : r);
    const pages = await pagesFor(f.env);
    if (pages === null) throw new Error("pages unconfigured");
    const id = random32();
    await insertGrantsSession(db, { sessionHash: await keyedHash(pages.key, grantsSessionHashInput(id)), subjectId: identityOf("staging").ownerSubjectId, createdAt: Math.floor(Date.now() / 1000) });
    const page = await (await f.send(new Request(`${f.origin}/oauth/grants`, { headers: { cookie: `${GRANTS_COOKIE}=${id}` } }))).text();
    for (const s of scopes.split(" ")) expect(page).toContain(`<code>${s}</code>`);
    expect(page.includes("For your agents: can't publish")).toBe(forAgents);
  });
});

describe("given the Owner answers that only they will use the app", () => {
  it("and it asked for Public Scopes, then it gets those at once, with no code", async () => {
    const f = fermata();
    const l = await linkFor(f, "repertoire:read tonic:read");
    expect(sorted((await tokensFrom(f, l, await answer(f, l, ONLY_ME))).scope)).toBe("repertoire:read tonic:read");
    expect(await held()).toEqual([]);
  });

  it("and it asked for a Private Scope, then what it asked for is held", async () => {
    const f = fermata();
    const l = await linkFor(f, "fugue:write tonic:read");
    expect(heldCookie(await answer(f, l, ONLY_ME))).not.toBeNull();
    expect(await held()).toEqual(["fugue:write tonic:read"]);
  });
});

describe("given an approval with no answer", () => {
  it("then the page comes back with an error that names the question, and the same link works once answered", async () => {
    const f = fermata();
    const l = await linkFor(f, PUBLIC);
    const r = await answer(f, l, "page=question&decision=approve");
    expect(r.status).toBe(400);
    const page = await r.clone().text();
    expect(page).toContain(NO_ANSWER);
    expect(page).toContain(QUESTION);
    expect(page).not.toMatch(/<input[^>]*\schecked/);
    await expectNothingDone(r);
    expect(heldCookie(await answer(f, l, YES))).not.toBeNull();
  });
});

describe("given the Owner presses Deny", () => {
  it.each(["page=question&decision=deny", "page=question&agents=yes&decision=deny", "page=plain&decision=deny", "decision=deny"])("with %s, then no answer is needed and the app gets access_denied", async (body) => {
    const f = fermata();
    expect(errorOf(await answer(f, await linkFor(f, PUBLIC), body))).toBe("access_denied");
    expect(await held()).toEqual([]);
  });
});

describe("given there is nothing to ask the Owner", () => {
  it("because the app asked for exactly the three, then there is no question and they are held as before", async () => {
    const f = fermata();
    const l = await linkFor(f, AGENTS);
    expect(await (await open(f, l)).text()).not.toContain(QUESTION);
    await answer(f, l, PLAIN);
    expect(await held()).toEqual([AGENTS]);
  });

  it.each([
    ["Repertoire isn't live", NO_REPERTOIRE],
    ["no authenticator is set up", NO_AUTHENTICATOR],
  ])("because %s, then there is no question and the app gets what it asked for", async (_why, over) => {
    const f = fermata(over);
    const l = await linkFor(f, "tonic:read");
    expect(await (await open(f, l)).text()).not.toContain(QUESTION);
    expect((await tokensFrom(f, l, await answer(f, l, PLAIN))).scope).toBe("tonic:read");
  });
});

describe("security: given a Visitor", () => {
  it("then the page asks nothing, and the agents' answer posted anyway gives nothing", async () => {
    const f = fermata();
    const l = await linkFor(f, PUBLIC, VISITOR_EMAIL);
    expect(await (await open(f, l)).text()).not.toContain(QUESTION);
    const r = await answer(f, l, YES);
    expect(r.status).toBe(409);
    expect(await r.clone().text()).not.toContain(QUESTION);
    await expectNothingDone(r);
    expect(sorted((await tokensFrom(f, l, await answer(f, l, PLAIN))).scope)).not.toContain("repertoire:propose");
  });
});

describe("security: given a form the page can't have sent", () => {
  it.each([
    "page=question&agents=yes&agents=no&decision=approve",
    "page=question&agents=yes&agents=yes&decision=approve",
    "page=question&agents=both&decision=approve",
    "page=question&agents=&decision=approve",
    "page=question&page=plain&decision=approve",
    "page=other&decision=approve",
    "page=plain&agents=yes&decision=approve",
    "page=plain&agents=no&decision=approve",
    `${YES}&decision=deny`,
  ])("%s, then nothing is granted and the link isn't spent", async (body) => {
    const f = fermata();
    const r = await answer(f, await linkFor(f, PUBLIC), body);
    expect(r.status).toBe(404);
    await expectNothingDone(r);
  });

  it("with Scopes of its own added, then only the answer counts", async () => {
    const f = fermata();
    await answer(f, await linkFor(f, PUBLIC), `${YES}&scope=repertoire%3Acurate&scopes=repertoire%3Acurate`);
    expect(await held()).toEqual([AGENTS]);
  });
});

describe("security: given an approval from a page that isn't the page any more", () => {
  it.each([
    ["the authenticator is gone", NO_AUTHENTICATOR, YES],
    ["the authenticator is gone", NO_AUTHENTICATOR, ONLY_ME],
    ["Repertoire stopped being live", NO_REPERTOIRE, YES],
  ])("with the question, when %s (%s: %s), then the page comes back without it", async (_why, over, body) => {
    const l = await linkFor(fermata(), "tonic:read");
    const r = await answer(fermata(over), l, body);
    expect(r.status).toBe(409);
    const page = await r.clone().text();
    expect(page).toContain(CHANGED);
    expect(page).not.toContain(QUESTION);
    await expectNothingDone(r);
  });

  it.each([
    ["without the question", PLAIN],
    ["that doesn't say which", "decision=approve"],
    ["that doesn't say which, with an answer", "agents=no&decision=approve"],
  ])("%s, when there is one now, then the page comes back with it, unanswered, and the same link works", async (_name, body) => {
    const f = fermata();
    const l = await linkFor(f, PUBLIC);
    const r = await answer(f, l, body);
    expect(r.status).toBe(409);
    const page = await r.clone().text();
    expect(page).toContain(CHANGED);
    expect(page).toContain(QUESTION);
    expect(page).not.toMatch(/<input[^>]*\schecked/);
    await expectNothingDone(r);
    expect(heldCookie(await answer(f, l, YES))).not.toBeNull();
  });

  it("with the question for a Private Scope, when no authenticator is set up any more, then the app is refused and nothing is held", async () => {
    const l = await linkFor(fermata(), "fugue:write");
    const r = await answer(fermata(NO_AUTHENTICATOR), l, ONLY_ME);
    expect(errorOf(r)).toBe("access_denied");
    expect(await held()).toEqual([]);
  });
});

describe("security: given the authenticator can't be read, for an app that asked for Public Scopes only", () => {
  it("then opening and answering say to try again, and never hide the question", async () => {
    const f = fermata({ DB: counting(true).DB });
    const l = await linkFor(f, PUBLIC);
    for (const r of [await open(f, l), await answer(f, l, YES), await answer(f, l, ONLY_ME), await answer(f, l, PLAIN)]) {
      expect(r.status).toBe(503);
      await expectNothingDone(r);
    }
  });

  it("then a Visitor's sign-in never reads it", async () => {
    const { seen, DB } = counting(true);
    const f = fermata({ DB });
    const l = await linkFor(f, PUBLIC, VISITOR_EMAIL);
    expect((await open(f, l)).status).toBe(200);
    expect(f.client.codeFrom(await answer(f, l, PLAIN))).not.toBeNull();
    expect(seen.count).toBe(0);
  });
});

describe("given an answer", () => {
  it.each([YES, ONLY_ME])("%s, then the authenticator is read once", async (body) => {
    const { seen, DB } = counting();
    const f = fermata({ DB });
    const l = await linkFor(f, "fugue:write");
    await answer(f, l, body);
    expect(await held()).toHaveLength(1);
    expect(seen.count).toBe(1);
  });
});

describe("security: given Repertoire stops being live between a yes and the code (D-379)", () => {
  it("then nothing is released", async () => {
    const f = fermata();
    const waiting = await answer(f, await linkFor(f, PUBLIC), YES);
    const r = await release(fermata(NO_REPERTOIRE), heldCookie(waiting));
    expect(f.client.codeFrom(r)).toBeNull();
    expect((await rows("audit_log")).filter((x) => x["event"] === "granted")).toEqual([]);
  });
});
