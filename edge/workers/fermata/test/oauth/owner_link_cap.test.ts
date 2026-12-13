// FER-0007 PR 4c (acceptance 13; D-34 as amended by D-331): the Owner's Sign-in link cap, per asking browser. While an
// unused, unexpired link for the Owner's address exists that the same
// browser asked for, a new one is not made or mailed, and the answer is the
// same as a sent link. Another browser still gets its link within D-268's
// count, so nobody can block the Owner's sign-in from their own browser.
// The email forms in the Workers runtime against real local D1 and KV, a
// fake siteverify and limiter, and the recording send_email binding.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { ownerLinkCap } from "../../src/domain/owner_grant/code.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { type EmailSignInDeps, emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { LIFETIMES, TEST_TURNSTILE_TOKEN, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();

const OWNER_EMAIL = identityOf("staging").ownerEmail;
const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// A per-address count well above what these tests ask for, so only the cap can hold a link back.
const ROOMY = JSON.stringify({ per_email: { count: 20, window_seconds: 1200 } });

async function setup() {
  const clock = { now: Math.floor(Date.now() / 1000) };
  const deps: EmailSignInDeps = { verify: async (v) => v.token === TEST_TURNSTILE_TOKEN, now: () => clock.now, random };
  const limiter = { limit: async () => ({ success: true }) };
  const f = fermataFor({ signIn: emailSignIn(deps), grants: grantsPage(deps), over: { SIGN_IN_IP_LIMIT: limiter, FERMATA_SIGN_IN_LIMITS: ROOMY } });
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const authorize = f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" });
  return { f, clock, authorize };
}

type S = Awaited<ReturnType<typeof setup>>;

/** Asks for a link from a browser (its cookie, or a new browser when none); answers the response and the browser's cookie. */
async function ask(s: S, o: { email?: string; cookie?: string; form?: "authorize" | "grants" } = {}) {
  const url = o.form === "grants" ? `${s.f.origin}/oauth/grants` : s.authorize;
  const r = await s.f.send(
    new Request(url, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: s.f.origin, "cf-connecting-ip": "192.0.2.44", ...(o.cookie === undefined ? {} : { cookie: o.cookie }) },
      body: new URLSearchParams({ email: o.email ?? OWNER_EMAIL, "cf-turnstile-response": TEST_TURNSTILE_TOKEN }).toString(),
    }),
  );
  return { r, cookie: o.cookie ?? (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "" };
}

const answerOf = async (r: Response) => ({ status: r.status, page: await r.text(), cookie: (r.headers.get("set-cookie") ?? "").replace(/^[^;]*/, "") });

describe("given the Owner's browser already holds an unused, unexpired link (acceptance 13)", () => {
  it("then asking again from that browser makes and mails nothing, answers exactly as a sent link, and logs that the cap held", async () => {
    const s = await setup();
    const first = await ask(s);
    const sent = await answerOf(first.r);
    const { result, lines } = await captured(async () => answerOf((await ask(s, { cookie: first.cookie })).r));
    expect(result).toEqual(sent);
    expect(s.f.mail.sent).toHaveLength(1);
    expect(await rows("sign_in_links")).toHaveLength(1);
    expect(lines.join("\n")).toContain('"outcome":"sign_in_owner_capped"');
  });

  it("then a link asked for on the Grants form from that browser is held back too: both forms sign the Owner in", async () => {
    const s = await setup();
    const first = await ask(s);
    const r = await ask(s, { cookie: first.cookie, form: "grants" });
    expect(r.r.status).toBe(200);
    expect(s.f.mail.sent).toHaveLength(1);
  });

  it("then, when the first link came from the Grants form, asking again from that browser on either form makes and mails nothing", async () => {
    const s = await setup();
    const first = await ask(s, { form: "grants" });
    await ask(s, { cookie: first.cookie, form: "grants" });
    await ask(s, { cookie: first.cookie });
    expect(s.f.mail.sent).toHaveLength(1);
    expect(await rows("sign_in_links")).toHaveLength(1);
  });

  it("then another browser still gets its own link within the per-address count (D-268)", async () => {
    const s = await setup();
    await ask(s);
    await ask(s);
    expect(s.f.mail.sent.map((m) => m.to)).toEqual([OWNER_EMAIL, OWNER_EMAIL]);
  });

  it("then once that link is used, the same browser gets a new one", async () => {
    const s = await setup();
    const first = await ask(s);
    await db.prepare("UPDATE sign_in_links SET used_at = ?1").bind(s.clock.now).run();
    await ask(s, { cookie: first.cookie });
    expect(s.f.mail.sent).toHaveLength(2);
  });

  it("then once that link's lifetime has passed, the same browser gets a new one; one second before, it doesn't", async () => {
    const s = await setup();
    const first = await ask(s);
    s.clock.now += LIFETIMES.sign_in_link - 1;
    await ask(s, { cookie: first.cookie });
    expect(s.f.mail.sent).toHaveLength(1);
    s.clock.now += 1;
    await ask(s, { cookie: first.cookie });
    expect(s.f.mail.sent).toHaveLength(2);
  });
});

describe("given a Visitor's address", () => {
  it("then the cap doesn't apply: the same browser gets each link it asks for, within the per-address count", async () => {
    const s = await setup();
    const first = await ask(s, { email: VISITOR_EMAIL });
    await ask(s, { email: VISITOR_EMAIL, cookie: first.cookie });
    expect(s.f.mail.sent.map((m) => m.to)).toEqual([VISITOR_EMAIL, VISITOR_EMAIL]);
  });
});

describe("security: given many requests for the Owner's address from one browser at once", () => {
  it("then one link is made and mailed: the cap is part of the one guarded insert", async () => {
    const s = await setup();
    const first = await ask(s, { email: VISITOR_EMAIL });
    await Promise.all(Array.from({ length: 8 }, () => ask(s, { cookie: first.cookie })));
    expect(s.f.mail.sent.filter((m) => m.to === OWNER_EMAIL)).toHaveLength(1);
    expect((await rows("sign_in_links")).filter((r) => r["email"] === OWNER_EMAIL)).toHaveLength(1);
  });
});

describe("security: given Counterpoint can't say whether a Subject is the Owner", () => {
  it("then the cap applies: a refusal fails toward fewer links, never more", () => {
    const owner = identityOf("staging").ownerSubjectId;
    expect(ownerLinkCap("not-a-subject-id", owner, LIFETIMES.sign_in_link)).toEqual({ linkLifetime: LIFETIMES.sign_in_link });
    expect(ownerLinkCap(owner, owner, LIFETIMES.sign_in_link)).toEqual({ linkLifetime: LIFETIMES.sign_in_link });
  });
});
