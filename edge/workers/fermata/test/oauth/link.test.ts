// FER-0003 PR 2 (acceptance 3 to 6; security 2, 5, 6 and 9 for links;
// D-266): /oauth/link/<token> in the Workers runtime against real local D1
// and KV. A link is minted the way PR 4's form will: its token and the
// browser cookie's keyed hashes, with the authorize query, in one batch.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { insertSignInLinkRequest } from "../../src/shell/storage/index.ts";
import { CSP, TURNSTILE_CSP } from "../../src/domain/pages/headers.ts";
import { LIFETIMES, TEST_SITEKEY, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();
afterEach(() => {
  vi.unstubAllGlobals();
});

type Fermata = ReturnType<typeof fermataFor>;
type Link = { token: string; browser: string; path: string; verifier: string; authQuery: string; cookie: string };

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random32 = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const now = () => Math.floor(Date.now() / 1000);

async function mint(f: Fermata, clientId: string, o: { email?: string; scope?: string; createdAt?: number; redirectUri?: string } = {}): Promise<Link> {
  const { verifier, challenge } = await pkce();
  const authQuery = new URL(f.client.authorizeUrl({ clientId, redirectUri: o.redirectUri ?? TEST_REDIRECT_URI, challenge, scope: o.scope ?? "echo:read" })).search.slice(1);
  const pages = await pagesFor(f.env);
  if (pages === null) throw new Error("pages unconfigured");
  const token = random32();
  const browser = random32();
  const stored = await insertSignInLinkRequest(
    db,
    { tokenHash: await keyedHash(pages.key, token), email: o.email ?? VISITOR_EMAIL, createdAt: o.createdAt ?? now() },
    { authQuery, browserHash: await keyedHash(pages.key, browser) },
  );
  if (!stored.ok) throw new Error(stored.error.code);
  return { token, browser, path: `/oauth/link/${token}`, verifier, authQuery, cookie: `${BROWSER_COOKIE}=${browser}` };
}

const open = (f: Fermata, path: string, cookie?: string) => f.send(new Request(`${f.origin}${path}`, { headers: cookie === undefined ? {} : { cookie }, redirect: "manual" }));
const decide = (f: Fermata, path: string, decision: string, o: { cookie?: string; origin?: string | null; site?: string; page?: string } = {}) =>
  f.send(
    new Request(`${f.origin}${path}`, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(o.origin === null ? {} : { origin: o.origin ?? f.origin }),
        ...(o.site === undefined ? {} : { "sec-fetch-site": o.site }),
        ...(o.cookie === undefined ? {} : { cookie: o.cookie }),
      },
      body: `${o.page ?? "page=plain"}&decision=${decision}`,
    }),
  );
const usedAt = async () => (await rows("sign_in_links")).map((r) => r["used_at"]);

describe("given a usable Sign-in link, when it is opened in the browser that asked", () => {
  it("then the consent screen names the client, its redirect host and the Scopes that will be granted, and nothing is consumed", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f), { scope: "echo:read fugue:write" });
    for (let i = 0; i < 2; i++) {
      const r = await open(f, l.path, l.cookie);
      expect(r.status).toBe(200);
      const page = await r.text();
      expect(page).toContain("Fixture Client");
      expect(page).toContain("client.example.test");
      expect(page).toContain("<code>echo:read</code>");
      expect(page).not.toContain("fugue:write");
      expect(page).toContain(`action="${l.path}"`);
      expect(r.headers.get("referrer-policy")).toBe("strict-origin");
      // D-267: only pages with the sign-in form let Turnstile's origin in; consent keeps the plain CSP.
      expect(r.headers.get("content-security-policy")).toBe(CSP);
    }
    expect(await usedAt()).toEqual([null]);
    expect(await rows("audit_log")).toEqual([]);
  });
});

describe("given the consent screen, when the person decides", () => {
  it("then Approve completes the Grant with those Scopes and the link is used", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const l = await mint(f, clientId);
    const r = await decide(f, l.path, "approve", { cookie: l.cookie });
    const got = f.client.codeFrom(r);
    expect(got?.state).toBe("fixture-state");
    const tokens = await f.client.exchange(clientId, got?.code ?? "", l.verifier);
    expect(tokens.status).toBe(200);
    expect(((await tokens.json()) as { scope: string }).scope).toBe("echo:read");
    expect((await usedAt())[0]).toBeTypeOf("number");
  });

  it("then Deny tells the client access was denied, uses the link, and no Grant exists", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const r = await decide(f, l.path, "deny", { cookie: l.cookie });
    const loc = new URL(r.headers.get("location") ?? "");
    expect(r.status).toBe(302);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect((await usedAt())[0]).toBeTypeOf("number");
    expect(await rows("audit_log")).toEqual([]);
    expect(await rows("subjects")).toEqual([]);
  });
});

describe("given a link used once", () => {
  it("when it is opened again in the browser that asked, then it says so and offers to start again with the email kept; elsewhere the generic page", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    expect((await decide(f, l.path, "approve", { cookie: l.cookie })).status).toBe(302);
    const again = await open(f, l.path, l.cookie);
    expect(again.status).toBe(410);
    const page = await again.text();
    expect(page).toContain("already used");
    expect(page).toContain(`value="${VISITOR_EMAIL}"`);
    // FER-0003 PR 3: the start-again form carries Turnstile, and only its page lets Turnstile's origin in.
    expect(page).toContain(`data-sitekey="${TEST_SITEKEY}"`);
    expect(again.headers.get("content-security-policy")).toBe(TURNSTILE_CSP);
    expect(page).toContain("for 7 minutes");
    expect(page).toContain(`action="/oauth/authorize?${l.authQuery.replace(/&/g, "&amp;")}"`);
    const elsewhere = await open(f, l.path, `${BROWSER_COOKIE}=${random32()}`);
    expect(elsewhere.status).toBe(404);
    expect(await elsewhere.text()).not.toContain(VISITOR_EMAIL);
    expect(elsewhere.headers.get("content-security-policy")).toBe(CSP);
  });

  it("when the sign-in settings are incomplete, then the used page's start-again form has no widget and the page keeps the plain CSP", async () => {
    const f = fermataFor({ over: { TURNSTILE_SECRET: undefined } });
    const l = await mint(f, await registered(f));
    expect((await decide(f, l.path, "approve", { cookie: l.cookie })).status).toBe(302);
    const again = await open(f, l.path, l.cookie);
    expect(again.status).toBe(410);
    expect(await again.text()).not.toContain("data-sitekey");
    expect(again.headers.get("content-security-policy")).toBe(CSP);
  });

  it("when it is approved again, then nothing more is granted", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    await decide(f, l.path, "approve", { cookie: l.cookie });
    const audit = (await rows("audit_log")).length;
    const second = await decide(f, l.path, "approve", { cookie: l.cookie });
    expect(second.status).toBe(410);
    expect((await rows("audit_log")).length).toBe(audit);
  });

  it("when two approvals race, then exactly one gets a code", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const both = await Promise.all([decide(f, l.path, "approve", { cookie: l.cookie }), decide(f, l.path, "approve", { cookie: l.cookie })]);
    expect(both.map((r) => r.status).sort()).toEqual([302, 410]);
    // The one that lost reads as used, with the configured lifetime on its start-again form.
    const lost = both.find((r) => r.status === 410);
    expect(await lost?.text()).toContain("for 7 minutes");
  });
});

describe("given an expired Sign-in link", () => {
  it("when it is opened or approved, then it says what happened and how to start again, and no Grant exists", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f), { createdAt: now() - LIFETIMES.sign_in_link - 5 });
    const opened = await open(f, l.path, l.cookie);
    expect(opened.status).toBe(410);
    const page = await opened.text();
    expect(page).toContain("has expired");
    expect(page).toContain("for 7 minutes");
    const approved = await decide(f, l.path, "approve", { cookie: l.cookie });
    expect(approved.status).toBe(410);
    expect(await approved.text()).toContain("for 7 minutes");
    expect(await rows("audit_log")).toEqual([]);
  });
});

describe("security: an attacker's authorization with someone else's email (login CSRF)", () => {
  it("given the person opens the link in their own browser, then they see the other-browser page, nothing is consumed and no Grant reaches the client", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const opened = await open(f, l.path);
    expect(opened.status).toBe(403);
    expect(await opened.text()).toContain("only in the browser where you asked");
    const approved = await decide(f, l.path, "approve", { cookie: `${BROWSER_COOKIE}=${random32()}` });
    expect(approved.status).toBe(403);
    expect(approved.headers.get("location")).toBeNull();
    expect(await usedAt()).toEqual([null]);
    expect(await rows("audit_log")).toEqual([]);
  });
});

describe("security: only a link's keyed hash is stored", () => {
  it("given a link, then no stored column holds its token or the cookie, and a guessed or altered token matches nothing", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const stored = JSON.stringify([...(await rows("sign_in_links")), ...(await rows("sign_in_link_requests"))]);
    expect(stored).not.toContain(l.token);
    expect(stored).not.toContain(l.browser);
    const altered = `${l.token.slice(0, 41)}${l.token[41] === "A" ? "B" : "A"}${l.token.slice(42)}`;
    for (const path of [`/oauth/link/${altered}`, `/oauth/link/${random32()}`, "/oauth/link/short", `/oauth/link/${l.token}x`]) {
      const r = await open(f, path, l.cookie);
      expect(r.status, path).toBe(404);
    }
  });
});

describe("security: a consent post from another origin", () => {
  it.each([["another origin", "https://attacker.example.test"], ["the null origin", "null"]])("from %s is refused as cross-site and consumes nothing", async (_name, origin) => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const r = await decide(f, l.path, "approve", { cookie: l.cookie, origin });
    expect(r.status).toBe(403);
    expect(await usedAt()).toEqual([null]);
  });

  it.each([["cross-site", "cross-site"], ["same-site", "same-site"], ["no Sec-Fetch-Site either", undefined]])("with no Origin and %s, is refused and consumes nothing", async (_name, site) => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const r = await decide(f, l.path, "approve", { cookie: l.cookie, origin: null, ...(site === undefined ? {} : { site }) });
    expect(r.status).toBe(403);
    expect(await usedAt()).toEqual([null]);
  });

  it("with no Origin but Sec-Fetch-Site same-origin, is accepted", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const r = await decide(f, l.path, "approve", { cookie: l.cookie, origin: null, site: "same-origin" });
    expect(r.status).toBe(302);
    expect((await usedAt())[0]).not.toBeNull();
  });
});

describe("security: a consent post larger than its form", () => {
  it("is read to 1 KiB only: anything longer decides nothing and consumes nothing", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const r = await f.send(
      new Request(`${f.origin}${l.path}`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie: l.cookie },
        body: `page=plain&decision=approve&pad=${"x".repeat(1100)}`,
      }),
    );
    expect(r.status).toBe(404);
    expect(await usedAt()).toEqual([null]);
  });
});

describe("security: opening and approving links logs no email, token, cookie or authorize query", () => {
  it("across every link page", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    const usable = await mint(f, clientId);
    const expired = await mint(f, clientId, { createdAt: now() - LIFETIMES.sign_in_link - 5 });
    const { lines } = await captured(async () => {
      await open(f, usable.path, usable.cookie);
      await open(f, usable.path);
      await decide(f, usable.path, "approve", { cookie: usable.cookie, origin: "https://attacker.example.test" });
      await decide(f, usable.path, "approve", { cookie: usable.cookie });
      await open(f, usable.path, usable.cookie);
      await open(f, expired.path, expired.cookie);
    });
    const all = lines.join("\n");
    for (const l of [usable, expired]) for (const banned of [l.token, l.browser, l.authQuery, VISITOR_EMAIL]) expect(all).not.toContain(banned);
  });
});

describe("given the pages' settings are missing", () => {
  it("then a link answers 503 and one line names the settings, never a value", async () => {
    const f = fermataFor({ over: { SITE_NAME: undefined, SIGN_IN_LINK_KEY: "not-a-key" } });
    const { result, lines } = await captured(() => open(f, `/oauth/link/${random32()}`));
    expect(result.status).toBe(503);
    expect(lines.join("\n")).toMatch(/pages_unconfigured.*SITE_NAME.*SIGN_IN_LINK_KEY/);
    expect(lines.join("\n")).not.toContain("not-a-key");
  });
});

describe("security: a link's request in storage (migration 0004)", () => {
  const hash = (n: number) => n.toString(16).padStart(64, "0");
  const insertLink = (n: number) => db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, ?2, ?3)").bind(hash(n), VISITOR_EMAIL, now()).run();
  const insertRequest = (n: number, query = "client_id=a", browser = hash(99)) =>
    db.prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?1, ?2, ?3)").bind(hash(n), query, browser).run();

  it("refuses a request without its link, a second request, a changed one, and a raw cookie or a query with other characters", async () => {
    await expect(insertRequest(1)).rejects.toThrow();
    await insertLink(1);
    await insertRequest(1);
    await expect(insertRequest(1)).rejects.toThrow();
    await expect(db.prepare("UPDATE sign_in_link_requests SET browser_hash = ?1").bind(hash(7)).run()).rejects.toThrow();
    await insertLink(2);
    await expect(insertRequest(2, "client_id=a", random32())).rejects.toThrow();
    await expect(insertRequest(2, "client_id=a b")).rejects.toThrow();
    await expect(insertRequest(2, "x".repeat(4097))).rejects.toThrow();
  });

  it("deletes a request with its link", async () => {
    await insertLink(3);
    await insertRequest(3);
    await db.prepare("DELETE FROM sign_in_links WHERE token_hash = ?1").bind(hash(3)).run();
    expect(await rows("sign_in_link_requests")).toEqual([]);
  });
});

describe("FER-0007: given the Owner's Sign-in link for a request with a Private scope", () => {
  // A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
  const secret = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
  const ownerEmail = identityOf("staging").ownerEmail;
  const ownerGrantCookie = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith("__Host-fermata-owner-grant=")) ?? null;

  it("when the consent page loads with the TOTP secret set, then it says a code from the authenticator will be asked for, shows the Scope, and nothing is written", async () => {
    const f = fermataFor({ over: { OWNER_TOTP_SECRET: secret } });
    const l = await mint(f, await registered(f), { email: ownerEmail, scope: "fugue:write" });
    const r = await open(f, l.path, l.cookie);
    expect(r.status).toBe(200);
    const page = await r.text();
    expect(page).toContain("<code>fugue:write</code>");
    expect(page).toContain("you'll be asked for a code from your authenticator app");
    expect(await usedAt()).toEqual([null]);
    expect(await rows("pending_owner_grants")).toEqual([]);
    expect(await rows("audit_log")).toEqual([]);
  });

  it("when the TOTP secret is not set, then the client gets access_denied and nothing is held", async () => {
    const f = fermataFor({ over: { OWNER_TOTP_SECRET: undefined } });
    const l = await mint(f, await registered(f), { email: ownerEmail, scope: "fugue:write" });
    const r = await open(f, l.path, l.cookie);
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get("location") ?? "").searchParams.get("error")).toBe("access_denied");
    expect(await rows("pending_owner_grants")).toEqual([]);
  });

  it("when the Owner approves, then the Owner-grant cookie is set, one pending is held, and the client gets no code", async () => {
    const f = fermataFor({ over: { OWNER_TOTP_SECRET: secret } });
    const l = await mint(f, await registered(f), { email: ownerEmail, scope: "fugue:write" });
    const r = await decide(f, l.path, "approve", { cookie: l.cookie, page: "page=question&agents=no" });
    expect(r.status).toBe(200);
    expect(r.headers.get("location")).toBeNull();
    expect(ownerGrantCookie(r)).toMatch(/; SameSite=Strict; Path=\/$/);
    expect(await rows("pending_owner_grants")).toHaveLength(1);
    expect((await f.kv.list({ prefix: "grant:" })).keys).toEqual([]);
  });
});

describe("FER-0014: given a request whose way back is this device", () => {
  const LOOPBACK = "http://127.0.0.1/callback";
  const ASKED = "http://127.0.0.1:33418/callback";
  const DOCUMENT = "https://apps.example.test/client.json";
  const approvedToTheEnd = async (f: Fermata, clientId: string, l: Link) => {
    const r = await decide(f, l.path, "approve", { cookie: l.cookie });
    const got = f.client.codeFrom(r);
    expect(`${got?.location.origin}${got?.location.pathname}`).toBe(ASKED);
    const tokens = await f.client.exchange(clientId, got?.code ?? "", l.verifier, { redirect_uri: ASKED });
    expect(tokens.status).toBe(200);
  };

  it("security: when a program borrows a known app's metadata document on any port, then the page names the document's host and shows the box, and approving completes as before", async () => {
    const f = fermataFor();
    vi.stubGlobal("fetch", async () =>
      Response.json({ client_id: DOCUMENT, client_name: "Known App", redirect_uris: [LOOPBACK], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
    );
    const l = await mint(f, DOCUMENT, { redirectUri: ASKED });
    const page = await (await open(f, l.path, l.cookie)).text();
    expect(page).toContain("details come from <strong>apps.example.test</strong>");
    expect(page).toContain("Approving sends access to a program on this device.");
    expect(page).toContain("<strong>127.0.0.1:33418</strong>");
    await approvedToTheEnd(f, DOCUMENT, l);
  });

  it("when the client registered itself, then the page says it chose its own name and shows the box, and approving completes as before", async () => {
    const f = fermataFor();
    const clientId = await registered(f, { redirect_uris: [LOOPBACK] });
    const l = await mint(f, clientId, { redirectUri: ASKED });
    const page = await (await open(f, l.path, l.cookie)).text();
    expect(page).toContain("This app chose its own name, and nobody has checked it.");
    expect(page).toContain("Approving sends access to a program on this device.");
    await approvedToTheEnd(f, clientId, l);
  });

  it("but when the way back is a website, then the page says where the name comes from and shows no box", async () => {
    const f = fermataFor();
    const l = await mint(f, await registered(f));
    const page = await (await open(f, l.path, l.cookie)).text();
    expect(page).toContain("This app chose its own name, and nobody has checked it.");
    expect(page).not.toContain("on this device");
  });
});
