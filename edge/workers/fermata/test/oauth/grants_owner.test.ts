// FER-0005 PR 4a (acceptance 3, D-326): the Owner's code step on the Grants
// page and the all-Grants view, on real local D1 and KV. An Owner session
// sees its own Grants and a code field; a valid code from the authenticator
// replaces the session (new id, same start, verified) and the page then
// lists every other Subject's Grants with the Subject's email. The step
// shares FER-0007's window, replay store, hourly lockout and alerts; a
// request without an Owner session, from another site or without a TOTP
// secret spends none of the Owner's budget. Revoking others: grants_owner_revoke.test.ts.
import { describe, expect, it, vi } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { insertGrantsSession } from "../../src/shell/storage/index.ts";
import { LIFETIMES, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, holdClockPerTest, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER = identityOf("staging").ownerSubjectId;
const STEP = "/oauth/grants/owner";

type F = ReturnType<typeof fermataFor>;

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const realNow = () => Math.floor(Date.now() / 1000);

async function codeFor(offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

function fermata(over: Record<string, unknown> = { OWNER_TOTP_SECRET: FIXTURE_SECRET }): F {
  return fermataFor({ over });
}

/** A Visitor Grant made through the test sign-in, so the Visitor's Subject and email are stored. */
async function visitorGrant(): Promise<void> {
  const v = fermataFor({ email: VISITOR_EMAIL });
  await v.client.signInAndRedeem(await registered(v));
}

/** A session row for subjectId started at createdAt: answers its cookie and hash. */
async function sessionFor(f: F, subjectId: string, createdAt = realNow()): Promise<{ cookie: string; hash: string }> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = random();
  const hash = await keyedHash(p.key, grantsSessionHashInput(id));
  const made = await insertGrantsSession(db, { sessionHash: hash, subjectId, createdAt });
  if (!made.ok) throw new Error(made.error.code);
  return { cookie: `${GRANTS_COOKIE}=${id}`, hash };
}

const page = (f: F, cookie: string) => f.send(new Request(`${f.origin}/oauth/grants`, { redirect: "manual", headers: { cookie } }));
const step = (f: F, cookie: string | null, code: string, headers: Record<string, string> = { origin: f.origin }) =>
  f.send(
    new Request(`${f.origin}${STEP}`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie === null ? {} : { cookie }), ...headers },
      body: new URLSearchParams({ code }).toString(),
    }),
  );

const events = async () => (await rows("audit_log")).map((e) => e["event"]);
const guesses = async () => (await rows("owner_code_failures")).length;
const sessions = async () => rows("grants_sessions");
const newCookie = (r: Response) => r.headers.get("set-cookie")?.split(";")[0] ?? "";

describe("given the Owner signed in to the Grants page, before the code step", () => {
  it("then the page lists the Owner's own Grants and a labelled code field, and nobody else's", async () => {
    await visitorGrant();
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER);
    const r = await page(f, cookie);
    const body = await r.text();
    expect(r.status).toBe(200);
    expect(body).toContain(`<form method="post" action="${STEP}" novalidate aria-label="Confirm with your authenticator">`);
    expect(body).toContain('<label for="owner-code">Code from your authenticator app or a backup code</label>');
    expect(body).toContain('autocomplete="one-time-code"');
    expect(body).not.toContain("inputmode");
    expect(body).not.toContain(VISITOR_EMAIL);
    expect(body).not.toContain("Everyone else's connections");
  });

  it("and no TOTP secret is configured, then no code field is offered and a posted code spends nothing", async () => {
    const f = fermata({ OWNER_TOTP_SECRET: undefined });
    const { cookie } = await sessionFor(f, OWNER);
    expect(await (await page(f, cookie)).text()).not.toContain(STEP);
    const r = await step(f, cookie, "123456");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants");
    expect(await guesses()).toBe(0);
  });
});

describe("given the Owner's Grants session, when a valid code is entered", () => {
  it("then the session is replaced (new id, same start, verified) and the page lists every other Subject's Grants with their email", async () => {
    await visitorGrant();
    const f = fermata();
    const started = realNow() - 60;
    const { cookie, hash } = await sessionFor(f, OWNER, started);
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants");
    const fresh = newCookie(r);
    expect(fresh).toMatch(new RegExp(`^${GRANTS_COOKIE}=[A-Za-z0-9_-]{43}$`));
    expect(fresh).not.toBe(cookie);
    expect(r.headers.getSetCookie()[0]).toBe(`${fresh}; Max-Age=${LIFETIMES.sign_in_link}; Secure; HttpOnly; SameSite=Strict; Path=/`);
    const now = await sessions();
    expect(now).toHaveLength(1);
    expect(now[0]?.["session_hash"]).not.toBe(hash);
    expect(now[0]?.["created_at"]).toBe(started);
    expect(now[0]?.["owner_verified"]).toBe(1);
    expect(await events()).toContain("owner_view_verified");
    expect(await guesses()).toBe(0);

    // With both cookies, as the browser sends them: the code signed it in to the Owner's own pages too (FER-0013).
    const body = await (await page(f, r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "))).text();
    expect(body).toContain('<h2 id="everyone">Everyone else\'s connections</h2>');
    expect(body).toContain(`<h3 id="subject-1">${VISITOR_EMAIL}</h3>`);
    expect(body).toContain("Fixture Client");
    expect(body).toContain(`aria-label="Revoke Fixture Client for ${VISITOR_EMAIL}"`);
    expect(body).not.toContain(STEP);
  });

  it("then the old session id no longer opens anything", async () => {
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER);
    expect((await step(f, cookie, await codeFor())).status).toBe(303);
    const old = await (await page(f, cookie)).text();
    expect(old).not.toContain("Your connections</h1>");
  });

  it("then the replaced session still ends at its first start's lifetime: the step never extends it", async () => {
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER, realNow() - LIFETIMES.sign_in_link + 2);
    const fresh = newCookie(await step(f, cookie, await codeFor()));
    vi.setSystemTime(Date.now() + 2_500);
    expect(await (await page(f, fresh)).text()).not.toContain("Your connections</h1>");
  });

  it("and the same code is entered again from another Owner session, then it is refused: a step serves one use", async () => {
    const f = fermata();
    const code = await codeFor();
    const a = await sessionFor(f, OWNER);
    expect((await step(f, a.cookie, code)).status).toBe(303);
    const b = await sessionFor(f, OWNER);
    const r = await step(f, b.cookie, code);
    expect(r.status).toBe(400);
    expect(await guesses()).toBe(1);
  });
});

describe("given the Owner's Grants session, when a wrong code is entered", () => {
  it("then the page says so in an error summary that names the field, keeps what was typed, and the session stays unverified", async () => {
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER);
    const r = await step(f, cookie, "000000");
    const body = await r.text();
    expect(r.status).toBe(400);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(body).toContain('<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">');
    expect(body).toContain('<a href="#owner-code">');
    expect(body).toContain('value="000000"');
    expect(body).toContain('aria-invalid="true"');
    expect((await sessions())[0]?.["owner_verified"]).toBe(0);
    expect(await events()).toContain("owner_totp_failed");
    expect(await guesses()).toBe(1);
  });

  it("five times in an hour, then the fifth enters the lockout, owner_view_denied is logged and the Owner is mailed at once; the sixth is locked", async () => {
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER);
    for (let i = 0; i < 4; i++) expect((await step(f, cookie, "000000")).status).toBe(400);
    const fifth = await step(f, cookie, "000000");
    expect(fifth.status).toBe(429);
    expect(await fifth.text()).toContain("Too many codes were wrong in the last hour.");
    expect(await events()).toContain("owner_view_denied");
    const mail = f.mail.sent.at(-1);
    expect(mail?.subject).toContain("Wrong codes on your connections page");
    expect(mail?.text).toContain("This sign-in could see your own connections and end them, but not see anyone else's.");
    expect(mail?.text).not.toContain("000000");
    expect(mail?.text).not.toContain(OWNER);
    const sent = f.mail.sent.length;
    const sixth = await step(f, cookie, await codeFor());
    expect(sixth.status).toBe(429);
    expect((await sessions())[0]?.["owner_verified"]).toBe(0);
    expect(f.mail.sent.length).toBe(sent);
  });
});

describe("security: who can spend the Owner's code budget on the Grants page", () => {
  it("given a Visitor's session, when a code is posted, then it goes back to the page and nothing is counted", async () => {
    await visitorGrant();
    const f = fermata();
    const visitor = String((await rows("subjects"))[0]?.["subject_id"]);
    const { cookie } = await sessionFor(f, visitor);
    expect(await (await page(f, cookie)).text()).not.toContain(STEP);
    const r = await step(f, cookie, await codeFor());
    expect(r.status).toBe(303);
    expect(await guesses()).toBe(0);
    expect((await sessions())[0]?.["owner_verified"]).toBe(0);
  });

  it("given no session, a forged one or another site, when a code is posted, then nothing is counted", async () => {
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER);
    expect((await step(f, null, "000000")).status).toBe(303);
    expect((await step(f, `${GRANTS_COOKIE}=${random()}`, "000000")).status).toBe(303);
    expect((await step(f, cookie, "000000", { origin: "https://elsewhere.example.test" })).status).toBe(403);
    expect((await step(f, cookie, "000000", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(await guesses()).toBe(0);
  });

  it("given a GET to the step, then it is refused with 405", async () => {
    const f = fermata();
    const r = await f.send(new Request(`${f.origin}${STEP}`, { redirect: "manual" }));
    expect(r.status).toBe(405);
  });

  it("given any step, when Fermata logs, then no code appears in any line", async () => {
    const f = fermata();
    const { cookie } = await sessionFor(f, OWNER);
    const code = await codeFor();
    const { lines } = await captured(async () => {
      await step(f, cookie, "987654");
      await step(f, cookie, code);
    });
    expect(lines.join("\n")).not.toContain("987654");
    expect(lines.join("\n")).not.toContain(code);
  });
});
