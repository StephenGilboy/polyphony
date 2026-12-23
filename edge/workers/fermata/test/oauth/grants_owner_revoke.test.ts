// FER-0005 PR 4b (acceptance 3, D-326, D-255): the Owner revokes another
// Subject's Grant from the all-Grants view, on real local D1 and KV. The
// form is the same as a person's own, carrying only the Grant id; the
// handler finds the Grant among the Subjects the view lists, writes
// `revoked_by_owner` under the Grant's own Subject first, then drops the
// library's record. Only a verified Owner session gets that far: an Owner
// before the code step, or a Visitor, revokes nothing of anyone else's.
import { describe, expect, it } from "vitest";
import { GRANTS_COOKIE, OWNER_VIEW_SUBJECTS_MAX, grantsSessionHashInput } from "../../src/domain/grants_view/grants_view.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { insertGrantsSession } from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, holdClockPerTest, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// A synthetic base32 TOTP secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER = identityOf("staging").ownerSubjectId;

type F = ReturnType<typeof fermataFor>;

const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const realNow = () => Math.floor(Date.now() / 1000);
const fermata = (): F => fermataFor({ over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });

async function codeNow(): Promise<string> {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000));
}

/** A Visitor's Grant with its tokens, made through the test sign-in. */
async function visitorGrant() {
  const v = fermataFor({ email: VISITOR_EMAIL });
  const { tokens } = await v.client.signInAndRedeem(await registered(v));
  const g = (await rows("audit_log")).filter((e) => e["event"] === "granted").at(-1);
  return { tokens, grantId: String(g?.["grant_id"]), subjectId: String(g?.["subject_id"]) };
}

/** A Grants session for subjectId: answers its cookie. */
async function sessionFor(f: F, subjectId: string): Promise<string> {
  const p = await pagesFor(f.env);
  if (p === null) throw new Error("pages unconfigured");
  const id = random();
  const made = await insertGrantsSession(db, { sessionHash: await keyedHash(p.key, grantsSessionHashInput(id)), subjectId, createdAt: realNow() });
  if (!made.ok) throw new Error(made.error.code);
  return `${GRANTS_COOKIE}=${id}`;
}

const post = (f: F, path: string, cookie: string, body: string) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body }));

/** An Owner session that passed the code step. */
async function verifiedOwner(f: F): Promise<string> {
  const r = await post(f, "/oauth/grants/owner", await sessionFor(f, OWNER), new URLSearchParams({ code: await codeNow() }).toString());
  if (r.status !== 303) throw new Error(`step: ${r.status}`);
  return r.headers.get("set-cookie")?.split(";")[0] ?? "";
}

const page = async (f: F, cookie: string, query = "") => (await f.send(new Request(`${f.origin}/oauth/grants${query}`, { redirect: "manual", headers: { cookie } }))).text();
const revoke = (f: F, cookie: string, grantId: string) => post(f, "/oauth/grants/revoke", cookie, `grant=${grantId}&confirm=yes`);
const ends = async (grantId: string) => (await rows("audit_log")).filter((e) => e["grant_id"] === grantId && e["event"] !== "granted").map((e) => [e["event"], e["subject_id"]]);
const libraryHas = async (f: F, subjectId: string, grantId: string) => (await f.kv.list({ prefix: `grant:${subjectId}:${grantId}` })).keys.length > 0;

describe("given the Owner's verified session, when the Owner revokes a Visitor's active Grant (acceptance 3)", () => {
  it("then revoked_by_owner is written under the Visitor's Subject, the library drops it, its token fails, and the status names the client and the email", async () => {
    const v = await visitorGrant();
    const f = fermata();
    const cookie = await verifiedOwner(f);
    expect((await f.authority().validateToken(v.tokens.access_token)).ok).toBe(true);
    const r = await revoke(f, cookie, v.grantId);
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/oauth/grants?revoked=${v.grantId}`);
    expect(await ends(v.grantId)).toEqual([["revoked_by_owner", v.subjectId]]);
    expect(await libraryHas(f, v.subjectId, v.grantId)).toBe(false);
    expect(await f.authority().validateToken(v.tokens.access_token)).toEqual({ ok: false });
    const after = await page(f, cookie, `?revoked=${v.grantId}`);
    expect(after).toContain(`Revoked Fixture Client for ${VISITOR_EMAIL}. It can no longer use their connection.`);
    expect(after).toContain("Revoked by the site owner on ");
  });

  it("then the Visitor's own page shows it revoked by the site owner, and revoking it again says nothing was revoked", async () => {
    const v = await visitorGrant();
    const f = fermata();
    const cookie = await verifiedOwner(f);
    expect((await revoke(f, cookie, v.grantId)).status).toBe(303);
    expect((await revoke(f, cookie, v.grantId)).headers.get("location")).toBe("/oauth/grants?result=nothing");
    expect(await ends(v.grantId)).toEqual([["revoked_by_owner", v.subjectId]]);
    const theirs = await page(f, await sessionFor(f, v.subjectId));
    expect(theirs).toContain("Revoked by the site owner on ");
    expect(theirs).not.toContain('action="/oauth/grants/revoke"');
  });

  it("and the end entry can't be written, then nothing is revoked and the page asks to try again (D-255)", async () => {
    const v = await visitorGrant();
    const f = fermata();
    const cookie = await verifiedOwner(f);
    const refusing = { prepare: (q: string) => (/INSERT INTO audit_log/.test(q) ? db.prepare("SELECT RAISE(ABORT, 'audit refused for the test')") : db.prepare(q)), batch: (b: Parameters<typeof db.batch>[0]) => db.batch(b) };
    const broken = fermataFor({ over: { OWNER_TOTP_SECRET: FIXTURE_SECRET, DB: refusing } });
    const r = await revoke(broken, cookie, v.grantId);
    expect(r.headers.get("location")).toBe("/oauth/grants?result=failed");
    expect(await ends(v.grantId)).toEqual([]);
    expect(await libraryHas(f, v.subjectId, v.grantId)).toBe(true);
    expect((await f.authority().validateToken(v.tokens.access_token)).ok).toBe(true);
  });
});

describe("given the Owner's verified session, when the Owner revokes one of the Owner's own Grants", () => {
  it("then it is the Subject's own revoke: `revoked`, not revoked_by_owner", async () => {
    const f = fermataFor({ email: identityOf("staging").ownerEmail, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    await f.client.signInAndRedeem(await registered(f));
    const mine = String((await rows("audit_log")).find((e) => e["event"] === "granted")?.["grant_id"]);
    const cookie = await verifiedOwner(f);
    expect((await revoke(f, cookie, mine)).headers.get("location")).toBe(`/oauth/grants?revoked=${mine}`);
    expect(await ends(mine)).toEqual([["revoked", OWNER]]);
  });
});

describe("security: given a session that isn't the verified Owner's, when it posts another Subject's Grant id", () => {
  it("then the Owner before the code step, and a Visitor, both get 'Nothing was revoked' and the Grant stays", async () => {
    const v = await visitorGrant();
    const f = fermata();
    const other = fermataFor({ email: "someone-else@example.test" });
    await other.client.signInAndRedeem(await registered(other));
    const stranger = String((await rows("subjects")).find((s) => s["email"] === "someone-else@example.test")?.["subject_id"]);
    for (const cookie of [await sessionFor(f, OWNER), await sessionFor(f, stranger)]) {
      expect((await revoke(f, cookie, v.grantId)).headers.get("location")).toBe("/oauth/grants?result=nothing");
    }
    expect(await ends(v.grantId)).toEqual([]);
    expect(await libraryHas(f, v.subjectId, v.grantId)).toBe(true);
  });

  it("then a made-up link naming another Subject's Grant, before the code step, names no client", async () => {
    const v = await visitorGrant();
    const f = fermata();
    const verified = await verifiedOwner(f);
    expect((await revoke(f, verified, v.grantId)).status).toBe(303);
    const before = await page(f, await sessionFor(f, OWNER), `?revoked=${v.grantId}`);
    expect(before).not.toContain("Revoked Fixture Client");
    expect(before).not.toContain('role="status"');
  });
});

describe(`given more than ${OWNER_VIEW_SUBJECTS_MAX} other Subjects, when the verified Owner opens the page`, () => {
  /** n Subjects with an email and no Grants, started `from` seconds from now and a second apart; listed by start. */
  async function manySubjects(n: number, from = 1): Promise<void> {
    await db
      .prepare(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) INSERT INTO subjects (subject_id, email, created_at) SELECT substr('FixtureMany' || printf('%03d', i) || '________________________________', 1, 43), 'many-' || i || '@example.test', unixepoch() + ?2 + i FROM n",
      )
      .bind(n, from - 1)
      .run();
  }

  it(`then exactly ${OWNER_VIEW_SUBJECTS_MAX} are listed and the page says only the first are shown, with the Owner's row not taking a place`, async () => {
    const f = fermataFor({ email: identityOf("staging").ownerEmail, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    await f.client.signInAndRedeem(await registered(f));
    await manySubjects(OWNER_VIEW_SUBJECTS_MAX + 1);
    const body = await page(f, await verifiedOwner(f));
    expect(body.match(/<h3 id="subject-\d+">/g)).toHaveLength(OWNER_VIEW_SUBJECTS_MAX);
    expect(body).not.toContain(identityOf("staging").ownerEmail);
    expect(body).toContain(`Only the first ${OWNER_VIEW_SUBJECTS_MAX} people are shown.`);
  });

  it(`and exactly ${OWNER_VIEW_SUBJECTS_MAX} others exist, then all are listed and the page doesn't say there are more`, async () => {
    const f = fermataFor({ email: identityOf("staging").ownerEmail, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    await f.client.signInAndRedeem(await registered(f));
    await manySubjects(OWNER_VIEW_SUBJECTS_MAX);
    const body = await page(f, await verifiedOwner(f));
    expect(body.match(/<h3 id="subject-\d+">/g)).toHaveLength(OWNER_VIEW_SUBJECTS_MAX);
    expect(body).not.toContain("people are shown.");
  });

  it("then a Grant held by a Subject past the listed ones can't be revoked from this page", async () => {
    const f = fermataFor({ email: identityOf("staging").ownerEmail, over: { OWNER_TOTP_SECRET: FIXTURE_SECRET } });
    await f.client.signInAndRedeem(await registered(f));
    // Started before the Owner, so the list reads them, then the Owner, then the Visitor last.
    await manySubjects(OWNER_VIEW_SUBJECTS_MAX, -100);
    const late = await visitorGrant();
    const { result: r, lines } = await captured(async () => revoke(f, await verifiedOwner(f), late.grantId));
    expect(r.headers.get("location")).toBe("/oauth/grants?result=nothing");
    expect(await ends(late.grantId)).toEqual([]);
    expect(lines.join("\n")).not.toContain(late.grantId);
  });
});
