// FER-0009 PR 5a (D-37, D-360; acceptance 1, 4 and 5): the panic button
// and the clear on the Owner's verified Grants page. Each takes one more
// Owner code; a code that releases writes the Lockdown row, its Audit
// entry and, for a press, the ends of work begun before it (live Pending
// owner holds, unused OAuth Sign-in links) in one batch with the code's
// own spend. A press when already on, or a clear when off, spends nothing
// and says so. On real local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic secret for these tests only, never anyone's.
const FIXTURE_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
// A Visitor's SubjectId, made up for these tests.
const VISITOR = "v".repeat(43);
const LOCKDOWN = "/oauth/grants/lockdown";

type F = ReturnType<typeof fermataFor>;
const owner = (): F => fermataFor({ email: OWNER_EMAIL, over: { OWNER_TOTP_SECRET: FIXTURE_TOTP } });

async function totpAt(offset: number): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_TOTP);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

/** A live Grants session for subjectId, verified at the Owner step when asked. */
async function session(f: F, subjectId = OWNER, verified = true): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await db
    .prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)")
    .bind(await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, Math.floor(Date.now() / 1000), verified ? 1 : 0)
    .run();
  return `${GRANTS_COOKIE}=${id}`;
}

const page = (f: F, cookie: string, query = "") => f.send(new Request(`${f.origin}/oauth/grants${query}`, { redirect: "manual", headers: { cookie } }));
const switchTo = (f: F, cookie: string, state: string, code: string, headers: Record<string, string> = { origin: f.origin }) =>
  f.send(new Request(`${f.origin}${LOCKDOWN}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie, ...headers }, body: new URLSearchParams({ state, code }).toString() }));

const lockdownRows = async () => (await rows("lockdown_events")).map((r) => ({ state: r["state"], via: r["via"] }));
const events = async () => (await rows("audit_log")).map((e) => e["event"]);
const hex = (c: string) => c.repeat(64);

/** A live Pending owner hold, made through authorize. */
async function hold(f: F): Promise<void> {
  const clientId = await registered(f);
  const { challenge } = await pkce();
  expect((await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" })).status).toBe(200);
}

/** Unused Sign-in links: one for an OAuth sign-in, one Grants link; and one OAuth link already used. */
async function links(): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  for (const [token, used] of [[hex("a"), null], [hex("b"), null], [hex("c"), now - 5]] as const) {
    await db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at, used_at) VALUES (?1, ?2, ?3, ?4)").bind(token, "someone@example.test", now - 10, used).run();
  }
  await db.prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?1, 'client_id=x', ?2)").bind(hex("a"), hex("d")).run();
  await db.prepare("INSERT INTO grants_link_requests (token_hash, browser_hash) VALUES (?1, ?2)").bind(hex("b"), hex("e")).run();
  await db.prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?1, 'client_id=x', ?2)").bind(hex("c"), hex("f")).run();
}

describe("given the Owner's verified Grants page and Lockdown off", () => {
  it("then it offers the panic button first, with its own code field", async () => {
    const f = owner();
    const text = await (await page(f, await session(f))).text();
    expect(text).toContain(`action="${LOCKDOWN}"`);
    expect(text).toContain("Lock everything down");
    expect(text).toContain('name="state" value="on"');
    expect(text.indexOf("Lock everything down")).toBeLessThan(text.indexOf("Backup codes"));
  });

  it("and the Owner presses with a code that releases, then Lockdown is on, from the web, and the Audit log says who", async () => {
    const f = owner();
    const cookie = await session(f);
    const r = await switchTo(f, cookie, "on", await totpAt(0));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/oauth/grants?lockdown=on");
    expect(await lockdownRows()).toEqual([{ state: "on", via: "web" }]);
    const entry = (await rows("audit_log")).find((e) => e["event"] === "lockdown_on");
    expect(entry?.["subject_id"]).toBe(OWNER);
    const text = await (await page(f, cookie, "?lockdown=on")).text();
    expect(text).toContain("Lockdown is on");
    expect(text).toContain("End Lockdown");
    expect(text).toContain('name="state" value="off"');
  });
});

describe("security: the press ends work begun before it, in the same batch", () => {
  it("then a live Pending owner hold is ended and an unused OAuth Sign-in link is used up; a Grants link and a used link are left alone", async () => {
    const f = owner();
    await hold(f);
    await links();
    expect((await switchTo(f, await session(f), "on", await totpAt(0))).status).toBe(303);
    expect((await rows("pending_owner_grants")).map((h) => h["end_reason"])).toEqual(["expired"]);
    const used = Object.fromEntries((await rows("sign_in_links")).map((l) => [l["token_hash"], l["used_at"] !== null]));
    expect(used).toEqual({ [hex("a")]: true, [hex("b")]: false, [hex("c")]: true });
  });
});

describe("security: a code that doesn't release changes nothing (security 4)", () => {
  it("then the page answers 400 with the error, no Lockdown row is written, and the guess is counted", async () => {
    const f = owner();
    const r = await switchTo(f, await session(f), "on", "000000");
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("That code didn&#39;t work");
    expect(await lockdownRows()).toEqual([]);
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });

  it("given a session that isn't the Owner's verified one, then nothing is written and no code is checked", async () => {
    const f = owner();
    for (const cookie of [await session(f, OWNER, false), await session(f, VISITOR, true), ""]) {
      const r = await switchTo(f, cookie, "on", await totpAt(0));
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe("/oauth/grants");
    }
    expect(await lockdownRows()).toEqual([]);
    expect(await rows("owner_code_failures")).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
  });

  it("given another site's form, then it is refused before anything is read", async () => {
    const f = owner();
    const r = await switchTo(f, await session(f), "on", await totpAt(0), { origin: "https://elsewhere.example.test" });
    expect(r.status).toBe(403);
    expect(await lockdownRows()).toEqual([]);
  });

  it("given a state that is neither on nor off, then nothing is checked or written", async () => {
    const f = owner();
    const r = await switchTo(f, await session(f), "maybe", await totpAt(0));
    expect(r.status).toBe(303);
    expect(await lockdownRows()).toEqual([]);
    expect(await rows("owner_totp_state")).toEqual([]);
  });
});

describe("given a press when Lockdown is already on, or a clear when it is off", () => {
  it("then nothing changes, no code is spent, and the page says so", async () => {
    const f = owner();
    const cookie = await session(f);
    const clear = await switchTo(f, cookie, "off", await totpAt(0));
    expect(clear.headers.get("location")).toBe("/oauth/grants?lockdown=unchanged");
    expect(await rows("owner_totp_state")).toEqual([]);
    expect(await (await page(f, cookie, "?lockdown=unchanged")).text()).toContain("Nothing changed");
    await switchTo(f, cookie, "on", await totpAt(0));
    const again = await switchTo(f, cookie, "on", await totpAt(1));
    expect(again.headers.get("location")).toBe("/oauth/grants?lockdown=unchanged");
    expect(await lockdownRows()).toEqual([{ state: "on", via: "web" }]);
  });
});

describe("given Lockdown is on, when the Owner clears it with a code that releases (acceptance 5)", () => {
  it("then Lockdown is off, the Audit log says so, and a new sign-in works", async () => {
    const f = owner();
    const cookie = await session(f);
    await switchTo(f, cookie, "on", await totpAt(-1));
    const r = await switchTo(f, cookie, "off", await totpAt(0));
    expect(r.headers.get("location")).toBe("/oauth/grants?lockdown=off");
    expect(await lockdownRows()).toEqual([{ state: "on", via: "web" }, { state: "off", via: "web" }]);
    expect((await events()).filter((e) => e === "lockdown_on" || e === "lockdown_off")).toEqual(["lockdown_on", "lockdown_off"]);
    expect(await (await page(f, cookie, "?lockdown=off")).text()).toContain("Lockdown is off");
    expect((await f.client.register()).clientId).not.toBeNull();
  });
});

describe("security: a status in the URL never claims a state Lockdown isn't in", () => {
  it("given ?lockdown=on while Lockdown is off, or a Visitor's page, then no Lockdown status is shown", async () => {
    const f = owner();
    expect(await (await page(f, await session(f), "?lockdown=on")).text()).not.toContain("Lockdown is on");
    expect(await (await page(f, await session(f, VISITOR, true), "?lockdown=unchanged")).text()).not.toContain("Nothing changed");
  });
});
