// FER-0003 PR 4 (acceptance 2; security 3, 7, 8 and 9 for the mail; D-269,
// D-46): the Sign-in mail. The email sign-in at /oauth/authorize in the
// Workers runtime, real local D1 and KV, a fake siteverify and limiter, and
// a recording send_email binding. The send runs in waitUntil, after the
// answer; the harness waits for it before a test reads what was sent.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { emailSignIn } from "../../src/shell/oauth/sign_in/email.ts";
import { TEST_CAPTURE_ADDRESS, TEST_SENDER, TEST_TURNSTILE_TOKEN, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, fermataFor, recordingMail, registered, rows } from "./harness.ts";

freshStorePerTest();

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function setup(o: { over?: Record<string, unknown>; random?: () => string } = {}) {
  const limiter = { limit: async () => ({ success: true }) };
  const verify = async (v: { token: string }) => v.token === TEST_TURNSTILE_TOKEN;
  const f = fermataFor({ signIn: emailSignIn({ verify, now: () => Math.floor(Date.now() / 1000), random: o.random ?? random }), over: { SIGN_IN_IP_LIMIT: limiter, ...o.over } });
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const url = f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "echo:read" });
  return { f, url };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const send = (s: Setup, email = VISITOR_EMAIL, h: Record<string, string> = {}) =>
  s.f.send(
    new Request(s.url, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: s.f.origin, "cf-connecting-ip": "192.0.2.44", ...h },
      body: new URLSearchParams({ email, "cf-turnstile-response": TEST_TURNSTILE_TOKEN }).toString(),
    }),
  );

const answerOf = async (r: Response) => ({ status: r.status, page: (await r.text()).replace(/fermata-sign-in=[^;"]*/, ""), cookie: (r.headers.get("set-cookie") ?? "").replace(/^[^;]*/, "") });

describe("given a Turnstile pass and an email (acceptance 2)", () => {
  it("then one Sign-in mail goes to the normalised address from the configured sender, carrying a link that opens this authorization's consent screen", async () => {
    const s = await setup();
    const r = await send(s, "Visitor@Example.test");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Check your inbox");
    expect(s.f.mail.sent).toHaveLength(1);
    const m = s.f.mail.sent[0];
    expect(m?.to).toBe(VISITOR_EMAIL);
    expect(m?.from).toBe(TEST_SENDER);
    expect(m?.subject).toBe("Your sign-in link for Example Site");
    expect(m?.text).toContain("for 7 minutes");
    const link = m?.text.match(new RegExp(`${s.f.origin}/oauth/link/[A-Za-z0-9_-]{43}`))?.[0];
    expect(link).toBeDefined();
    // The link is the one stored: opened in the browser that asked, it shows the consent screen.
    const cookie = r.headers.get("set-cookie")?.split(";")[0] ?? "";
    const opened = await s.f.send(new Request(link ?? "", { headers: { cookie } }));
    expect(opened.status).toBe(200);
    expect(await opened.text()).toContain("Fixture Client");
  });

  it("then the mail is plain text with no HTML, and names no client, Scope or IP", async () => {
    const s = await setup();
    await send(s);
    const m = s.f.mail.sent[0];
    expect(Object.keys(m ?? {}).sort()).toEqual(["from", "subject", "text", "to"]);
    expect(m?.text).not.toMatch(/<|Fixture Client|echo:read|192\.0\.2/);
  });
});

describe("security: given staging and an address not on its allowlist (security 8, D-46)", () => {
  it("then nothing is made or sent, and the answer is the same as for an allowed address; the capture address and the Owner's are allowed", async () => {
    const s = await setup();
    const owner = identityOf("staging").ownerEmail;
    const allowed = await answerOf(await send(s, TEST_CAPTURE_ADDRESS));
    const refused = await answerOf(await send(s, "stranger@example.test"));
    expect(refused).toEqual(allowed);
    expect((await send(s, owner)).status).toBe(200);
    expect(s.f.mail.sent.map((m) => m.to)).toEqual([TEST_CAPTURE_ADDRESS, owner]);
    expect(await rows("sign_in_links")).toHaveLength(2);
  });

  it("then a missing or malformed capture address on staging answers 503 naming it, and never mails anyone", async () => {
    for (const [name, bad] of [["MAIL_CAPTURE_ADDRESS", undefined], ["MAIL_CAPTURE_ADDRESS", "not-an-address"], ["MAIL_CAPTURE_ADDRESS", "capture@example.test\nBcc: x@example.test"]] as const) {
      const s = await setup({ over: { [name]: bad } });
      const { result, lines } = await captured(async () => send(s));
      expect(result.status, `${name}=${String(bad)}`).toBe(503);
      expect(lines.join("\n")).toContain(name);
      expect(s.f.mail.sent).toEqual([]);
    }
  });
});

describe("security: given an email with header-injection characters (security 7)", () => {
  it("then it is refused before anything is checked, made or sent, and isn't echoed back", async () => {
    const s = await setup();
    for (const typed of ["visitor@example.test\r\nBcc: victim@example.test", "visitor@example.test\nX: y", "visitor\u0000@example.test", "visitor@example.test\u0085"]) {
      const r = await send(s, typed);
      expect(r.status).toBe(400);
      const page = await r.text();
      expect(page).toContain("Enter an email address like");
      expect(page).not.toContain("victim");
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect(s.f.mail.sent).toEqual([]);
    expect(await rows("sign_in_links")).toEqual([]);
  });
});

describe("security: given a send that fails (security 3, 9)", () => {
  it("then the answer is the same as a sent one, and the log holds only the E_* code: no address, link or token", async () => {
    let n = 0;
    const tokens = () => `${"T".repeat(42)}${"AEIM"[n++ % 4]}`;
    const ok = await setup({ random: tokens });
    const sent = await answerOf(await send(ok));
    const s = await setup({ over: { SIGN_IN_MAIL: recordingMail({ code: "E_DELIVERY_FAILED", message: "delivery to visitor@example.test failed" }) }, random: tokens });
    const { result, lines } = await captured(async () => answerOf(await send(s)));
    expect(result).toEqual(sent);
    const log = lines.join("\n");
    expect(log).toContain('"code":"E_DELIVERY_FAILED"');
    expect(log).not.toMatch(/visitor|example\.test|TTTT|oauth\/link|delivery to/);
  });

  it("then an error with no code, or a code that isn't Email Service's shape, logs as other", async () => {
    // The two allowlisted addresses in turn, so the per-email limit never decides.
    const owner = identityOf("staging").ownerEmail;
    for (const [failWith, email] of [[{}, VISITOR_EMAIL], [{ code: "visitor@example.test" }, owner], [{ code: "E_" + "X".repeat(60) }, VISITOR_EMAIL]] as const) {
      const s = await setup({ over: { SIGN_IN_MAIL: recordingMail(failWith) } });
      const { lines } = await captured(async () => send(s, email));
      const log = lines.join("\n");
      expect(log).toContain('"code":"other"');
      expect(log).not.toContain("visitor");
    }
  });
});

describe("given the mail settings are missing or wrong (D-269)", () => {
  it.each([
    ["SIGN_IN_SENDER", undefined],
    ["SIGN_IN_SENDER", "not an address"],
    ["SIGN_IN_SENDER", "sign-in@example.test\r\nBcc: x@example.test"],
    ["SIGN_IN_MAIL", undefined],
    ["SIGN_IN_MAIL", { notSend: true }],
  ])("then with %s missing or wrong the form answers 503, names it in the log and sends nothing", async (name, value) => {
    const s = await setup({ over: { [name]: value } });
    const { result, lines } = await captured(async () => s.f.send(new Request(s.url, { redirect: "manual" })));
    expect(result.status).toBe(503);
    expect(lines.join("\n")).toContain(name);
    expect(lines.join("\n")).not.toContain(TEST_SENDER);
  });
});

describe("security: given production (D-46)", () => {
  it("then there is no allowlist, and a capture address there is refused rather than quietly limiting who can sign in", async () => {
    const { readMailConfig } = await import("../../src/domain/sign_in/mail.ts");
    expect(readMailConfig({ SIGN_IN_SENDER: TEST_SENDER, MAIL_CAPTURE_ADDRESS: TEST_CAPTURE_ADDRESS }, "production")).toEqual({ ok: false, problems: ["MAIL_CAPTURE_ADDRESS"] });
    const read = readMailConfig({ SIGN_IN_SENDER: TEST_SENDER }, "production");
    expect(read.ok && read.value.allowlist).toBeNull();
  });
});
