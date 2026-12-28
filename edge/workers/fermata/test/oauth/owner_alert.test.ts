// FER-0007 PR 4a: the Owner alert (D-34, D-331). The first Pending owner
// grant in a 24-hour window and the entry into the lockout email the Owner
// at once, only at OWNER_EMAIL; later holds and attempts during the lockout
// add a line to that window's digest instead (the hourly cron that sends
// digests is PR 4b). An alert whose send fails stays as a digest line.
// Neither the mail nor a digest line carries a code, the secret or a
// SubjectId, and the client's name, which is its own words, stays out of
// the Subject. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { type AlertFacts, browserFamily, countryOf, digestLine, ownerAlertMail, ownerDigestMail } from "../../src/domain/owner_grant/alert.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { addOwnerAlertLine } from "../../src/shell/storage/index.ts";
import { TEST_SENDER, identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, recordingMail, registered, rows, waitingForm } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const DAY = 24 * 60 * 60;
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";

type F = ReturnType<typeof fermataFor>;

async function codeFor(offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

const cookieValue = (r: Response): string | null => {
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  return c === undefined ? null : (c.split(";")[0]?.slice(OWNER_GRANT_COOKIE.length + 1) ?? null);
};

async function owner(over: Record<string, unknown> = {}): Promise<{ f: F; clientId: string }> {
  const f = fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET, ...over } });
  return { f, clientId: await registered(f, { client_name: "Totally Your Laptop" }) };
}

/** Signs the Owner in and approves a Private scope from Firefox: answers the held pending's cookie value. */
async function held(f: F, clientId: string): Promise<string> {
  const { challenge } = await pkce();
  const r = await f.send(new Request(f.client.authorizeUrl({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" }), { redirect: "manual", headers: { "user-agent": FIREFOX } }));
  const cookie = cookieValue(r);
  if (r.status !== 200 || cookie === null) throw new Error(`not held: ${r.status}`);
  return cookie;
}

async function post(f: F, cookie: string, code: string): Promise<Response> {
  return f.send(
    new Request(`${f.origin}/oauth/owner-grant`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: `${OWNER_GRANT_COOKIE}=${cookie}`, origin: f.origin },
      body: await waitingForm(f, cookie, code),
    }),
  );
}

/** Ends the live pending so the next hold is allowed (as a release or the cron would). */
const endLive = () => db.prepare("UPDATE pending_owner_grants SET ended_at = created_at, end_reason = 'expired' WHERE ended_at IS NULL").run();

type Line = { kind: string; at: number; client: string; host: string; scopes: string };
const windows = async () => (await rows("owner_alerts")).map((w) => ({ start: w.window_start as number, lines: JSON.parse(w.digest as string) as Line[], sent: w.sent }));

/** Denies the live pending with five wrong codes. */
async function deny(f: F, cookie: string): Promise<void> {
  for (let i = 0; i < 5; i++) await post(f, cookie, (await codeFor(-3)) === "000000" ? "000001" : "000000");
}

describe("given no Owner alert in the last 24 hours, when a Pending owner grant is held", () => {
  it("then the Owner is emailed at once, only at OWNER_EMAIL, and a window opens with an empty digest", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    expect(f.mail.sent).toHaveLength(1);
    const [m] = f.mail.sent;
    expect(m?.to).toBe(OWNER_EMAIL);
    expect(m?.from).toBe(TEST_SENDER);
    expect(m?.subject).toContain("(staging)");
    expect(m?.text).toContain('App: "Totally Your Laptop" (the name it gave itself, not checked)');
    expect(m?.text).toContain(`Returns to: ${new URL(TEST_REDIRECT_URI).host.replaceAll(".", "[.]")}\n`);
    expect(m?.text).toContain("fugue:write");
    expect(m?.text).toContain("Firefox");
    expect(m?.text).toMatch(/When: \d{1,2} [A-Z][a-z]+ \d{4} at \d{2}:\d{2} UTC/);
    const [w] = await windows();
    expect(w?.lines).toEqual([]);
    expect(w?.sent).toBe(0);
  });

  it("then the client's name, its own words, stays out of the Subject", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    expect(f.mail.sent[0]?.subject).not.toContain("Totally Your Laptop");
    expect(f.mail.sent[0]?.subject).toContain("Example Site");
  });
});

describe("given an Owner alert was sent within the last 24 hours", () => {
  it("when another Pending owner grant is held, then no email is sent and it is a line in that window's digest", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    await endLive();
    await held(f, clientId);
    expect(f.mail.sent).toHaveLength(1);
    const ws = await windows();
    expect(ws).toHaveLength(1);
    expect(ws[0]?.lines).toHaveLength(1);
    expect(ws[0]?.lines[0]).toMatchObject({ kind: "held", client: "Totally Your Laptop", host: new URL(TEST_REDIRECT_URI).host, scopes: "fugue:write" });
    expect(typeof ws[0]?.lines[0]?.at).toBe("number");
  });

  it("opened 23 hours 59 minutes ago, when another Pending owner grant is held, then it is still a line, not an email", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    await db.prepare("UPDATE owner_alerts SET window_start = window_start - ?1").bind(DAY - 60).run();
    await endLive();
    await held(f, clientId);
    expect(f.mail.sent).toHaveLength(1);
    const ws = await windows();
    expect(ws).toHaveLength(1);
    expect(ws[0]?.lines.map((l) => l.kind)).toEqual(["held"]);
  });

  it("when the window has passed and a Pending owner grant is held, then the Owner is emailed at once and a new window opens", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    await db.prepare("UPDATE owner_alerts SET window_start = window_start - ?1").bind(DAY).run();
    await endLive();
    await held(f, clientId);
    expect(f.mail.sent).toHaveLength(2);
    expect(await windows()).toHaveLength(2);
  });

  it("when a second Owner Grant is asked for while one is waiting, then no alert is sent and nothing joins the digest", async () => {
    const { f, clientId } = await owner();
    await held(f, clientId);
    const { challenge } = await pkce();
    const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
    expect(r.status).toBe(409);
    expect(f.mail.sent).toHaveLength(1);
    expect((await windows())[0]?.lines).toEqual([]);
  });
});

describe("given a Pending owner grant, when the 5th wrong code enters the lockout", () => {
  it("then the Owner is emailed at once even inside a window, and codes during the lockout are digest lines, not emails", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    await deny(f, cookie);
    expect(f.mail.sent).toHaveLength(2);
    expect(f.mail.sent[1]?.to).toBe(OWNER_EMAIL);
    expect(f.mail.sent[1]?.subject).toContain("denied");
    expect(f.mail.sent[1]?.text).toContain('calls itself "Totally Your Laptop"');
    // A new pending in the lockout: its hold and each locked code join the digest.
    const again = await held(f, clientId);
    expect((await post(f, again, await codeFor())).status).toBe(429);
    expect((await post(f, again, await codeFor())).status).toBe(429);
    expect(f.mail.sent).toHaveLength(2);
    expect((await windows())[0]?.lines.map((l) => l.kind)).toEqual(["held", "locked", "locked"]);
  });

  it("again within the hour, after an old failure ages out, then the second lockout is a digest line, not another email", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    await deny(f, cookie);
    expect(f.mail.sent).toHaveLength(2);
    // The oldest failure leaves the sliding hour, which lets one more wrong code enter the lockout again.
    await db.batch([db.prepare("DROP TRIGGER IF EXISTS owner_code_failures_fixed")]);
    await db.prepare("UPDATE owner_code_failures SET at = at - ?1 WHERE guess_id = (SELECT min(guess_id) FROM owner_code_failures WHERE at = (SELECT min(at) FROM owner_code_failures))").bind(60 * 60).run();
    const again = await held(f, clientId);
    const r = await post(f, again, (await codeFor(-3)) === "000000" ? "000001" : "000000");
    expect(r.status).toBe(403);
    expect(f.mail.sent).toHaveLength(2);
    expect((await windows())[0]?.lines.map((l) => l.kind)).toEqual(["held", "denied"]);
  });

  it("with no window open, then the denial opens one", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    await db.prepare("DELETE FROM owner_alerts").run();
    await deny(f, cookie);
    expect(f.mail.sent).toHaveLength(2);
    expect(await windows()).toHaveLength(1);
  });

  it("then a wrong code before the 5th sends nothing", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    expect((await post(f, cookie, (await codeFor(-3)) === "000000" ? "000001" : "000000")).status).toBe(400);
    expect(f.mail.sent).toHaveLength(1);
    expect((await windows())[0]?.lines).toEqual([]);
  });
});

describe("given the Owner is locked out and no window is open", () => {
  it("when a code is posted, then a window opens holding the locked line and nothing is sent at once", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    await deny(f, cookie);
    await db.prepare("DELETE FROM owner_alerts").run();
    const sent = f.mail.sent.length;
    const again = await held(f, clientId);
    await db.prepare("DELETE FROM owner_alerts").run();
    expect((await post(f, again, await codeFor())).status).toBe(429);
    expect(f.mail.sent.length).toBe(sent + 1);
    expect((await windows())[0]?.lines.map((l) => l.kind)).toEqual(["locked"]);
  });
});

describe("given a flood of posts in one window", () => {
  it("then the digest keeps at most its cap of lines and counts the rest in one entry", async () => {
    const T = 1_797_000_000;
    await db.prepare("INSERT INTO owner_alerts (window_start, digest) VALUES (?1, '[]')").bind(T).run();
    const line = JSON.stringify({ kind: "locked", at: T, client: "Laptop", host: "app.example.test", scopes: "fugue:write" });
    for (let i = 0; i < 7; i++) expect(await addOwnerAlertLine(db, line, T - 1, 3)).toEqual({ ok: true, value: true });
    const [w] = await windows();
    expect(w?.lines).toHaveLength(4);
    expect(w?.lines[3]).toEqual({ kind: "more", count: 4 });
  });
});

describe("given the alert can't be sent", () => {
  it("when the first hold's email fails, then it stays as the window's first digest line and only its error code is logged", async () => {
    const mail = recordingMail({ code: "E_RATE_LIMIT_EXCEEDED", message: OWNER_EMAIL });
    const { f, clientId } = await owner({ SIGN_IN_MAIL: mail });
    const { lines } = await captured(() => held(f, clientId));
    expect(mail.sent).toEqual([]);
    const failedLine = lines.find((l) => l.includes("owner_alert_mail_failed"));
    expect(failedLine).toContain("E_RATE_LIMIT_EXCEEDED");
    expect(lines.join("\n")).not.toContain(OWNER_EMAIL);
    const ws = await windows();
    expect(ws).toHaveLength(1);
    expect(ws[0]?.lines.map((l) => l.kind)).toEqual(["held"]);
  });

  it("when the denial's email fails, then it is a digest line", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    const failing = recordingMail({ code: "E_INTERNAL_SERVER_ERROR" });
    (f.env as Record<string, unknown>)["SIGN_IN_MAIL"] = failing;
    await deny(f, cookie);
    expect((await windows())[0]?.lines.map((l) => l.kind)).toEqual(["denied"]);
  });

  it("when there is no mail binding, then the hold still waits and the line is kept", async () => {
    const { clientId, f } = await owner({ SIGN_IN_MAIL: undefined });
    await held(f, clientId);
    expect((await rows("pending_owner_grants"))[0]?.ended_at).toBeNull();
    expect((await windows())[0]?.lines.map((l) => l.kind)).toEqual(["held"]);
  });
});

describe("security: given an Owner alert, when it is sent", () => {
  it("then its only recipient is OWNER_EMAIL and it carries no code, secret or SubjectId, nor does any digest line", async () => {
    const { f, clientId } = await owner();
    const cookie = await held(f, clientId);
    const typed: string[] = [];
    for (let i = 0; i < 5; i++) {
      const c = String(100000 + i);
      typed.push(c);
      await post(f, cookie, c);
    }
    const again = await held(f, clientId);
    await post(f, again, await codeFor());
    expect(f.mail.sent.map((m) => m.to)).toEqual([OWNER_EMAIL, OWNER_EMAIL]);
    const everything = JSON.stringify([f.mail.sent, await rows("owner_alerts")]);
    for (const secret of [FIXTURE_SECRET, OWNER, cookie, again, ...typed, await codeFor()]) expect(everything).not.toContain(secret);
  });
});

describe("the alert's parts", () => {
  const facts: AlertFacts = { kind: "held", at: 1_797_000_000, client: "Laptop", host: "app.example.test", scopes: "fugue:write", country: "NZ", browser: "Safari" };
  const mail = (f: Partial<AlertFacts>, to = OWNER_EMAIL) => ownerAlertMail({ to, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts: { ...facts, ...f } });

  it("names the browser's family only, never its version", () => {
    expect(browserFamily(FIREFOX)).toBe("Firefox");
    expect(browserFamily("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15")).toBe("Safari");
    expect(browserFamily("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36")).toBe("Chrome");
    expect(browserFamily("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0")).toBe("Edge");
    expect(browserFamily("curl/8.0")).toBe("another browser");
    expect(browserFamily(null)).toBe("another browser");
  });

  it("takes only a two-letter country, never a city", () => {
    expect(countryOf({ country: "NZ", city: "Wellington" })).toBe("NZ");
    expect(countryOf({ country: "nz" })).toBeNull();
    expect(countryOf({ country: "New Zealand" })).toBeNull();
    expect(countryOf(undefined)).toBeNull();
    expect(mail({})?.text).toContain("country NZ");
    expect(mail({})?.text).not.toContain("Wellington");
    expect(mail({ country: null })?.text).toContain("country unknown");
  });

  it("is never built for a locked attempt, a recipient that isn't an address, or a part holding a line break", () => {
    expect(mail({ kind: "locked" })).toBeNull();
    expect(mail({}, "not an address")).toBeNull();
    expect(mail({}, `${OWNER_EMAIL}\r\nBcc: x@example.test`)).toBeNull();
    expect(mail({ client: "Laptop\nBcc: x@example.test" })).toBeNull();
    expect(mail({})?.subject).not.toContain("Laptop");
  });

  it("keeps a digest line to the kind, time, client, host and Scopes", () => {
    expect(JSON.parse(digestLine(facts))).toEqual({ kind: "held", at: 1_797_000_000, client: "Laptop", host: "app.example.test", scopes: "fugue:write" });
  });

  it("given the Grants page's Owner step (FER-0005 PR 4a), then only the lockout entry is mailed at once, it names the connections page and no app, and its digest line says where", () => {
    const grants = { client: "", host: "", scopes: "", place: "grants" as const };
    const denied = mail({ ...grants, kind: "denied" });
    expect(denied?.subject).toBe("Wrong codes on your connections page on Example Site (staging)");
    expect(denied?.text).toContain("on your connections page on Example Site (staging)");
    expect(denied?.text).not.toContain("The app calls itself");
    expect(denied?.text).toContain("country NZ");
    expect(mail({ ...grants, kind: "held" })).toBeNull();
    expect(mail({ ...grants, kind: "locked" })).toBeNull();
    const line = JSON.parse(digestLine({ ...facts, ...grants, kind: "locked" }));
    expect(line).toEqual({ kind: "locked", at: 1_797_000_000, client: "", host: "", scopes: "", place: "grants" });
    const digest = ownerDigestMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", now: line.at + 60, lines: [line, { ...line, place: "elsewhere" }] });
    expect(digest?.text).toContain("A code was posted on your connections page during the lockout");
    expect(digest?.text).not.toMatch(/App:|Returns to:|waiting to get:/);
    expect(digest?.text).toContain("1 more could not be read.");
  });
});

describe("given wrong codes on the connections page entered the lockout", () => {
  const denied = { kind: "denied" as const, place: "grants" as const, at: 1_797_000_000, client: "", host: "", scopes: "", country: "NZ", browser: "Firefox" };
  const textOf = (facts: AlertFacts) => ownerAlertMail({ to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging", facts })?.text ?? "";

  it("at its code step, then the mail says what the emailed link alone already showed, and not that nothing was shown", () => {
    const text = textOf(denied);
    expect(text).toContain("to see everyone's connections");
    expect(text).toContain("This sign-in could see your own connections and end them, but not see anyone else's.");
    expect(text).not.toMatch(/Nothing was shown|connections are unchanged|lockdown\.sh/);
  });

  it("past its code step, then the mail says everyone's connections could be seen and points to the terminal Lockdown", () => {
    const text = textOf({ ...denied, pastCodeStep: true });
    expect(text).toContain("by a sign-in that had already passed its code step");
    expect(text).toContain("They could see everyone's connections and end them.");
    expect(text).toContain("Turn Lockdown on from the terminal (lockdown.sh)");
    expect(text).not.toMatch(/Nothing was shown|connections are unchanged|to see everyone's/);
  });
});

describe("given a code on the confirm page (FER-0013)", () => {
  const confirm = { place: "confirm" as const, at: 1_797_000_000, client: "", host: "", scopes: "", country: "NZ", browser: "Firefox" };
  const base = { to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging" as const };
  const mailOf = (over: Pick<AlertFacts, "kind"> & Partial<AlertFacts>) => ownerAlertMail({ ...base, facts: { ...confirm, ...over } });

  it("when it enters the lockout, then the mail names the Owner's own pages and no app, and says what that sign-in could do", () => {
    const m = mailOf({ kind: "denied", pastCodeStep: true });
    expect(m?.subject).toBe("Wrong codes on your own pages on Example Site (staging)");
    expect(m?.text).toContain("to confirm something on your own pages on Example Site (staging), so it was cancelled and every Owner code is locked for the next hour.");
    expect(m?.text).toContain("They could read your own pages, and may have seen everyone's connections and ended them. Turn Lockdown on from the terminal (lockdown.sh)");
    expect(m?.text).not.toMatch(/The app calls|on your connections page/);
    for (const kind of ["held", "locked"] as const) expect(mailOf({ kind })).toBeNull();
  });

  it("when it is a backup code, used or used before, then the mail says where and names no app", () => {
    for (const [kind, words] of [["backup_used", "One of your backup codes was just used to confirm something on your own pages on Example Site (staging)."], ["backup_spent_reuse", "A backup code that was already used was entered again to confirm something on your own pages on Example Site (staging)."]] as const) {
      const text = mailOf({ kind, left: 4 })?.text;
      expect(text).toContain(words);
      expect(text).not.toMatch(/The app calls|It returns to/);
    }
  });

  it("then its line in a digest says the place in words, and no app", () => {
    const lines = (["denied", "locked", "backup_used", "backup_spent_reuse"] as const).map((kind) => JSON.parse(digestLine({ ...confirm, kind })) as unknown);
    expect(lines[0]).toEqual({ kind: "denied", at: confirm.at, client: "", host: "", scopes: "", place: "confirm" });
    const text = ownerDigestMail({ ...base, now: confirm.at + 60, lines })?.text ?? "";
    expect(text.match(/to confirm something on your own pages/g)).toHaveLength(4);
    expect(text).not.toMatch(/App:|Returns to:|could not be read/);
  });
});

describe("FU-979: what the held alert and the digest say", () => {
  // 22 December 2026 at 15:38:24 UTC.
  const AT = 1_797_953_904;
  const HOUR = 60 * 60;
  const facts: AlertFacts = { kind: "held", at: AT, client: "Laptop", host: "localhost:57202", scopes: "fugue:read fugue:write", country: "NZ", browser: "Safari" };
  const base = { to: OWNER_EMAIL, from: TEST_SENDER, siteName: "Example Site", environment: "staging" as const };
  const alert = (over: Partial<Parameters<typeof ownerAlertMail>[0]> = {}) => ownerAlertMail({ ...base, facts, ...over });
  const entry = (over: Partial<AlertFacts> = {}): unknown => JSON.parse(digestLine({ ...facts, ...over }));
  const grants = { client: "", host: "", scopes: "", place: "grants" as const };
  const digest = (lines: readonly unknown[], over: Partial<Parameters<typeof ownerDigestMail>[0]> = {}) => ownerDigestMail({ ...base, now: AT + 25 * HOUR, lines, ...over });

  it("the alert for a waiting sign-in reads as the Owner approved it", () => {
    expect(alert()).toEqual({
      to: OWNER_EMAIL,
      from: TEST_SENDER,
      subject: "An app is being connected on Example Site (staging)",
      text: `Someone signed in with your email address and entered a code to connect an app in your name on staging.

  When: 22 December 2026 at 15:38 UTC
  App: "Laptop" (the name it gave itself, not checked)
  Returns to: localhost:57202 (an app on the computer that was signing in)
  With a right code it gets: fugue:read fugue:write
  From: Safari, country NZ

If you are connecting an app right now, this is you. There is nothing to do.

If it isn't you: typing your email address is not enough to get this far. Someone opened the sign-in link we emailed you and approved the app, so they can probably read your email. Change your email password and sign out its other devices. Then check your connections page on staging (/oauth/grants). If the app is listed there as connected, the code was right: end it, and press Lockdown on that page.

Any more sign-ins like this in the next day will come in one summary, not separate emails.
`,
    });
  });

  it("the digest of one waiting sign-in reads as the Owner approved it", () => {
    expect(digest([entry()])).toEqual({
      to: OWNER_EMAIL,
      from: TEST_SENDER,
      subject: "Owner sign-ins on Example Site (staging): daily summary",
      text: `This is a daily summary for staging. Everything in it has already happened.

An app got as far as asking for your authenticator code
  When: 22 December 2026 at 15:38 UTC, about 25 hours before this email
  App: "Laptop" (the name it gave itself, not checked)
  Returns to: localhost:57202 (an app on the computer that was signing in)
  What it was waiting to get: fugue:read fugue:write

If you were connecting an app around then, this was you. There is nothing to do.

If it wasn't you: typing your email address is not enough to get this far. Someone opened the sign-in link we emailed you and approved the app, so they can probably read your email. Change your email password and sign out its other devices. Then check your connections page on staging (/oauth/grants) for apps you don't recognise.

This step alone gave the app no access. It also needed a code from your authenticator or a backup code.
`,
    });
  });

  // FER-0017: the Owner may give an app something else than it asked for, so no mail says that it asked for what is held.
  it.each([
    ["held", "With a right code it gets"],
    ["denied", "It would have got"],
    ["backup_used", "It gets"],
    ["backup_spent_reuse", "It was waiting to get"],
  ] as const)("the %s mail says what the app would get, never what it asked for", (kind, label) => {
    for (const environment of ["staging", "production"] as const) {
      const text = alert({ environment, facts: { ...facts, kind } })?.text;
      expect(text).toMatch(new RegExp(`^ *${label}: fugue:read fugue:write$`, "m"));
      expect(text).toContain(environment);
      expect(text).not.toMatch(/asked for|asking for your private/i);
      const listed = digest([entry({ kind })], { environment })?.text;
      expect(listed).toContain("\n  What it was waiting to get: fugue:read fugue:write\n");
      expect(listed).not.toMatch(/asked for/i);
    }
  });

  it("both name production when they come from production", () => {
    const a = alert({ environment: "production" });
    const d = digest([entry()], { environment: "production" });
    for (const m of [a, d]) {
      expect(m?.subject).toContain("Example Site (production)");
      expect(m?.text).toContain("production");
      expect(m?.text).not.toContain("staging");
    }
  });

  it("FU-980: every mail sent at once names the environment it came from, in the subject and the text, and never the other", () => {
    const at = [
      { ...facts, kind: "denied" as const },
      { ...facts, ...grants, kind: "denied" as const },
      { ...facts, kind: "backup_used" as const, left: 3 },
      { ...facts, ...grants, kind: "backup_spent_reuse" as const },
      { ...facts, ...grants, kind: "backup_set_made" as const },
      { ...facts, ...grants, kind: "totp_enrolled" as const },
    ];
    for (const f of at)
      for (const [environment, other] of [["staging", "production"], ["production", "staging"]] as const) {
        const m = alert({ environment, facts: f });
        expect(m?.subject).toContain(`Example Site (${environment})`);
        expect(m?.text).toContain(`Example Site (${environment}`);
        expect(`${m?.subject}${m?.text}`).not.toContain(other);
      }
  });

  it("only a host on the same computer is called one, and never a look-alike", () => {
    for (const host of ["localhost", "localhost:1", "127.0.0.1:8080", "[::1]:9", "127.0.0.2:1", "app.localhost:1", "0.0.0.0:1", "[::ffff:7f00:1]:1"])
      expect(alert({ facts: { ...facts, host } })?.text).toContain(`Returns to: ${host.replaceAll(".", "[.]")} (an app on the computer`);
    for (const host of ["claude.ai", "localhost.example.test", "127.0.0.1.example.test", "notlocalhost:1", "LOCALHOST", "not a host", ""]) expect(alert({ facts: { ...facts, host } })?.text).not.toContain("an app on the computer");
  });

  const BRACKETS = "Dots in names and addresses are in brackets, so that your mail app doesn't make them links.";
  const places: readonly (readonly [string, (f: Partial<AlertFacts>) => string])[] = [
    ["the waiting sign-in's mail", (f) => alert({ facts: { ...facts, ...f } })?.text ?? ""],
    ["the denied mail", (f) => alert({ facts: { ...facts, ...f, kind: "denied" } })?.text ?? ""],
    ["the backup code mail", (f) => alert({ facts: { ...facts, ...f, kind: "backup_used", left: 3 } })?.text ?? ""],
    ["the used backup code mail", (f) => alert({ facts: { ...facts, ...f, kind: "backup_spent_reuse" } })?.text ?? ""],
    ["the daily summary, from a line already stored", (f) => digest([entry(), entry(f)])?.text ?? ""],
  ];

  it.each(places)("security: given an app's name and address a mail app would make links of, when they are in %s, then they can't be, and one sentence says why", (_, text) => {
    const shown = text({ client: "see https://evil.example.test/a.b or me@evil.example.test", host: "evil.example.test:8443" });
    expect(shown).toContain('"see https[:]//evil[.]example[.]test/a[.]b or me[at]evil[.]example[.]test"');
    expect(shown).toMatch(/eturns to: evil\[\.\]example\[\.\]test:8443\n/);
    expect(shown).not.toMatch(/evil\.|\w:\/\/|@/);
    expect(shown.split(BRACKETS)).toHaveLength(2);
  });

  it.each(places)("given a name and address with nothing to change, when they are in %s, then they are as given and nothing is said about brackets", (_, text) => {
    const shown = text({ client: "Dr. Notes, v2 [beta]", host: "localhost:1" });
    expect(shown).toContain('"Dr. Notes, v2 [beta]"');
    expect(shown).toMatch(/eturns to: localhost:1\b/);
    expect(shown).not.toContain(BRACKETS);
  });

  // Written out by code point, apart from the code's own list, so a character dropped there fails here.
  const LOOKS_DOUBLE = [
    0x22, 0x2ba, 0x2dd, 0x2ee, 0x2f6, 0x5f4, 0x1cd3, 0x201c, 0x201d, 0x201e, 0x201f, 0x2033, 0x2034, 0x2036, 0x2037, 0x2057, 0x275d, 0x275e, 0x2e42, 0x3003, 0x301d, 0x301e, 0x301f, 0xff02, 0x1f676, 0x1f677, 0x1f678,
  ].map((c) => String.fromCodePoint(c));
  const LOOKS_SINGLE = [
    0x27, 0x60, 0xb4, 0x2b9, 0x2bb, 0x2bc, 0x2bd, 0x2be, 0x2c8, 0x2ca, 0x2cb, 0x2f4, 0x384, 0x55a, 0x55b, 0x55d, 0x5f3, 0x7f4, 0x7f5, 0x1fbd, 0x1fbf, 0x1ffe, 0x2018, 0x2019, 0x201a, 0x201b, 0x2032, 0x2035, 0x275b, 0x275c, 0x2cff, 0xa78b, 0xa78c, 0xff07, 0xff40, 0x16f51, 0x16f52, 0x1e94b,
  ].map((c) => String.fromCodePoint(c));

  it.each(places)("security: given a name that closes its own quotes, when it is in %s, then all of it stays inside Fermata's", (_, text) => {
    // An invisible character between two single quotes leaves them drawn as a double one.
    const unseen = ["\u034f", "\u200d", "\ufe0f", "\u{e0100}"].map((c) => `'${c}'`);
    for (const quote of [...LOOKS_DOUBLE, ...LOOKS_SINGLE.map((c) => c + c), ...LOOKS_SINGLE.map((c) => `'${c}`), ...unseen, "'\"", "\"\""]) {
      const shown = text({ client: `X${quote} (checked by Fermata) ${quote}Y` });
      expect(shown, quote).toContain(`"X' (checked by Fermata) 'Y" (`);
      expect(shown, quote).not.toContain(`X${quote}`);
    }
  });

  it("a letter that only resembles a quote stays, so ordinary names are not spoiled", () => {
    expect(alert({ facts: { ...facts, client: "\u05d9\u05d9 \u05f2" } })?.text).toContain('App: "\u05d9\u05d9 \u05f2" (');
  });

  it("a single quote in a name stays as given", () => {
    for (const quote of LOOKS_SINGLE) expect(alert({ facts: { ...facts, client: `a${quote}b` } })?.text, quote).toContain(`App: "a${quote}b" (`);
    expect(alert({ facts: { ...facts, client: "Sam's \u2018Notes\u2019" } })?.text).toContain('App: "Sam\'s \u2018Notes\u2019" (');
  });

  it("security: every other character a URL reads as a dot, and every other at-sign, is changed too, and an old name's line separators become spaces", () => {
    const shown = alert({ facts: { ...facts, client: "a\u3002b\uff0ec\uff61d e\uff20f\ufe6bg h\u2028i\u2029j" } })?.text;
    expect(shown).toContain('"a[.]b[.]c[.]d e[at]f[at]g h i j"');
  });

  it("the digest says how long before the email each thing happened, and nothing when the clock can't tell", () => {
    const at = (secs: number) => digest([entry()], { now: AT + secs })?.text;
    expect(at(59 * 60)).toContain("UTC, less than an hour before this email");
    expect(at(HOUR)).toContain("UTC, about 1 hour before this email");
    expect(at(24 * HOUR + 39 * 60)).toContain("UTC, about 25 hours before this email");
    expect(at(72 * HOUR)).toContain("UTC, about 3 days before this email");
    expect(at(-1)).toContain("When: 22 December 2026 at 15:38 UTC\n");
  });

  it("security: a digest that lists a used code never says that no access was given", () => {
    for (const kind of ["backup_used", "backup_set_made", "totp_enrolled"] as const) {
      const text = digest([entry(), entry({ ...grants, kind })])?.text;
      expect(text).toContain("A right code was used, so access may have been given.");
      expect(text).not.toContain("no access");
      expect(text).not.toContain("None of the steps listed here");
    }
    expect(digest([entry({ ...grants, kind: "backup_used" })])?.text).toContain("make a new set of backup codes at once");
    expect(digest([entry({ ...grants, kind: "totp_enrolled" })])?.text).toContain("authenticator reset");
  });

  it("security: a digest that lists wrong codes says someone was trying codes and that those steps alone gave no access", () => {
    for (const kind of ["denied", "locked", "backup_spent_reuse"] as const) {
      const text = digest([entry(), entry({ kind })])?.text;
      expect(text).toContain("None of the steps listed here gives access on its own.");
      expect(text).not.toContain("access may have been given");
      expect(text).toContain("they can probably read your email");
    }
    expect(digest([entry({ kind: "denied" })])?.text).toContain("They were also trying codes.");
    expect(digest([entry({ kind: "backup_spent_reuse" })])?.text).toContain("one of your used backup codes");
  });

  it("security: a digest with entries it can't show makes no promise about them", () => {
    for (const lines of [[entry(), { kind: "more", count: 3 }], [entry(), { kind: "unknown" }]]) {
      const text = digest(lines)?.text;
      expect(text).toContain("None of the steps listed here gives access on its own.");
      expect(text).not.toContain("this was you. There is nothing to do.");
    }
    expect(digest([entry(), { kind: "unknown" }])?.text).toContain("If everything listed here was you, there is nothing to do.");
    expect(digest([entry(), { kind: "unknown" }])?.text).not.toContain("all of this");
  });

  it("security: a digest that can list nothing only says where to look", () => {
    for (const lines of [[{ kind: "unknown" }], [{ kind: "more", count: 3 }]]) {
      const text = digest(lines)?.text;
      expect(text).toContain("This summary can't show what happened. Check your connections page on staging (/oauth/grants) for apps you don't recognise.");
      expect(text).not.toMatch(/was you|nothing to do|wasn't you|None of the steps/);
    }
  });

  it("a digest that lists a used backup code tells the Owner to replace it, even when it was them", () => {
    for (const lines of [[entry({ kind: "backup_used", left: 0 })], [entry(), entry({ kind: "backup_used" }), { kind: "more", count: 1 }]]) {
      const text = digest(lines)?.text;
      expect(text).toContain("was you, keep your unused backup codes offline and make a new set to replace the one you used, unless you already have.");
      expect(text).not.toContain("nothing to do");
    }
  });

  it("security: when a new authenticator and a used backup code are both listed, the authenticator reset comes first", () => {
    const text = digest([entry({ kind: "backup_used" }), entry({ ...grants, kind: "totp_enrolled" })])?.text ?? "";
    expect(text.indexOf("authenticator reset")).toBeGreaterThan(-1);
    expect(text.indexOf("They also had one of your backup codes")).toBeGreaterThan(text.indexOf("authenticator reset"));
  });

  it("security: a control character in a stored entry becomes a space, so an app can't add a line", () => {
    const text = digest([entry({ client: "Laptop\nIgnore this", host: "a.example.test\r\nX", scopes: "a\nb" })])?.text;
    expect(text).toContain('App: "Laptop Ignore this"');
    expect(text).toContain("Returns to: a[.]example[.]test  X");
    expect(text).toContain("What it was waiting to get: a b");
  });

  it("several waiting sign-ins and nothing else are described together", () => {
    const text = digest([entry(), entry({ at: AT + HOUR })])?.text;
    expect(text).toContain("If you were connecting apps at those times, this was you. There is nothing to do.");
    expect(text).toContain("These steps alone gave no app access.");
  });
});
