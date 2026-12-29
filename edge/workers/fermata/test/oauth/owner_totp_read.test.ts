// FER-0017 PR 2: whether the Owner's authenticator is set up is one read with
// three answers. A read that fails, or a stored secret that doesn't open,
// is never taken for "none set up": the page says to try again, with the
// Sign-in link unspent, nothing held and a waiting request kept. On real
// local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { BROWSER_COOKIE } from "../../src/domain/sign_in/links.ts";
import { deployFingerprint, ownerTotpSealKeyFrom, sealOwnerTotp } from "../../src/shell/owner_grant/sealed.ts";
import { codeAt, decodeOwnerTotpSecret, ownerTotpFor, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { keyedHash, pagesFor } from "../../src/shell/pages.ts";
import { insertSignInLinkRequest } from "../../src/shell/storage/index.ts";
import { identityOf } from "../fixtures/config.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { VISITOR_EMAIL, db, fermataFor, holdClockPerTest, registered, rows, waitingForm } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// Synthetic secrets and a synthetic 32-byte seal key, for these tests only, never anyone's.
const SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const STORED_SECRET = Uint8Array.from({ length: 20 }, (_, i) => (i * 7 + 3) & 0xff);
const SEAL_KEY = ["QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNk", "ZWY"].join("");
const { ownerEmail: OWNER_EMAIL, ownerSubjectId: OWNER } = identityOf("staging");
const ENROLMENT_READ = "SELECT enrolment_id AS id, sealed";

type F = ReturnType<typeof fermataFor>;
type State = "ready" | "none set up" | "a failed read" | "a stored secret that doesn't open";
const UNAVAILABLE = ["a failed read", "a stored secret that doesn't open"] as const;

/** D1 that counts the reads of the Owner's enrolment, and fails them when told to. */
function enrolmentReads(fail: () => boolean) {
  const seen = { count: 0 };
  const store = {
    prepare: (q: string) => {
      if (q.startsWith(ENROLMENT_READ)) {
        seen.count += 1;
        if (fail()) throw new Error("d1 down");
      }
      return db.prepare(q);
    },
    batch: (s: Parameters<typeof db.batch>[0]) => db.batch(s),
  };
  return { seen, store };
}

/** A Live enrolment over the deploy secret, sealed under SEAL_KEY. */
async function liveEnrolment(): Promise<void> {
  const key = await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: SEAL_KEY });
  const deploy = decodeOwnerTotpSecret(SECRET);
  if (key === null || deploy === null) throw new Error("fixture key");
  const id = "0123456789abcdef0123456789abcdef";
  const s = await sealOwnerTotp(key, STORED_SECRET, { owner: OWNER, enrolmentId: id });
  const at = Math.floor(Date.now() / 1000) - 60;
  await db
    .prepare("INSERT INTO owner_totp_enrolments (enrolment_id, owner_subject, session_ref, began_with, sealed, iv, replaces_fp, created_at) VALUES (?1, ?2, ?3, 'backup', ?4, ?5, ?6, ?7)")
    .bind(id, OWNER, "a".repeat(64), s.sealed, s.iv, await deployFingerprint(deploy), at)
    .run();
  await db.prepare("UPDATE owner_totp_enrolments SET confirmed_at = ?2 WHERE enrolment_id = ?1").bind(id, at + 1).run();
}

/** A Fermata whose authenticator is in `state`; `set` changes a readable one to failing later. */
async function fermataIn(state: State, email = OWNER_EMAIL) {
  let failing = state === "a failed read";
  const { seen, store } = enrolmentReads(() => failing);
  // "doesn't open": a Live enrolment, and no key to open it with.
  if (state === "a stored secret that doesn't open") await liveEnrolment();
  const f = fermataFor({ email, over: { OWNER_TOTP_SECRET: state === "none set up" ? undefined : SECRET, DB: store } });
  return { f, seen, fail: () => (failing = true), recover: () => (failing = false) };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random32 = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

/** A Sign-in link for `email`, as the form makes it. */
async function linkFor(f: F, email = OWNER_EMAIL, scope = "fugue:write"): Promise<{ path: string; cookie: string }> {
  const { challenge } = await pkce();
  const authQuery = new URL(f.client.authorizeUrl({ clientId: await registered(f), redirectUri: TEST_REDIRECT_URI, challenge, scope })).search.slice(1);
  const pages = await pagesFor(f.env);
  if (pages === null) throw new Error("pages unconfigured");
  const [token, browser] = [random32(), random32()];
  const made = await insertSignInLinkRequest(
    db,
    { tokenHash: await keyedHash(pages.key, token), email, createdAt: Math.floor(Date.now() / 1000) },
    { authQuery, browserHash: await keyedHash(pages.key, browser) },
  );
  if (!made.ok) throw new Error(made.error.code);
  return { path: `/oauth/link/${token}`, cookie: `${BROWSER_COOKIE}=${browser}` };
}

type Link = Awaited<ReturnType<typeof linkFor>>;
const open = (f: F, l: Link) => f.send(new Request(`${f.origin}${l.path}`, { headers: { cookie: l.cookie }, redirect: "manual" }));
const form = (f: F, path: string, cookie: string, body: string) =>
  f.send(new Request(`${f.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, cookie }, body }));
/** The Owner's approval from the screen for a Private Scope, with a code that is wrong, so what is held stays held. */
const answer = (f: F, l: Link, decision: "approve" | "deny", page = "page=private&shown=fugue%3Awrite&code=12") => form(f, l.path, l.cookie, `${page}&decision=${decision}`);
const PLAIN = "page=plain";
const errorOf = (r: Response) => new URL(r.headers.get("location") ?? "https://none.example.test").searchParams.get("error");
const spent = async () => (await rows("sign_in_links")).filter((r) => r["used_at"] !== null).length;
const heldCookie = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith(`${OWNER_GRANT_COOKIE}=`))?.split(";")[0] ?? null;

async function expectTryAgain(r: Response): Promise<void> {
  expect(r.status).toBe(503);
  expect(await r.text()).toContain("Try again later");
  expect(r.headers.getSetCookie()).toEqual([]);
  expect(r.headers.get("location")).toBeNull();
}

describe("the one read of the Owner's authenticator", () => {
  it.each([
    ["ready", "Ready"],
    ["none set up", "None"],
    ["a failed read", "Unavailable"],
    ["a stored secret that doesn't open", "Unavailable"],
  ] as const)("given %s, then it answers %s", async (state, want) => {
    const { f } = await fermataIn(state);
    expect((await ownerTotpFor(f.env, f.env["DB"] as never, OWNER)).kind).toBe(want);
  });

  it("given a failed read with no deploy secret either, then it is still Unavailable, never None", async () => {
    const { store } = enrolmentReads(() => true);
    expect((await ownerTotpFor({}, store as never, OWNER)).kind).toBe("Unavailable");
  });
});

describe("security: given the Owner's link for a Private Scope and an authenticator that can't be read", () => {
  it.each(UNAVAILABLE)("for %s, when the link is opened, then the page says to try again, and nothing is spent or held", async (state) => {
    const { f } = await fermataIn(state);
    const l = await linkFor(f);
    const { result, lines } = await captured(() => open(f, l));
    await expectTryAgain(result);
    expect(lines.some((x) => x.includes("owner_totp_unavailable"))).toBe(true);
    expect(await spent()).toBe(0);
  });

  it.each(UNAVAILABLE)("for %s, when the Owner approves, then the page says to try again, the link is unspent, and nothing is held or recorded", async (state) => {
    const { f } = await fermataIn(state);
    await expectTryAgain(await answer(f, await linkFor(f), "approve"));
    expect(await spent()).toBe(0);
    for (const t of ["pending_owner_grants", "audit_log", "subjects"] as const) expect(await rows(t), t).toEqual([]);
  });

  it("when the read works again, then the same link still does", async () => {
    const { f, recover } = await fermataIn("a failed read");
    const l = await linkFor(f);
    await expectTryAgain(await answer(f, l, "approve"));
    recover();
    expect(heldCookie(await answer(f, l, "approve"))).not.toBeNull();
    expect(await spent()).toBe(1);
  });

  it.each(UNAVAILABLE)("for %s, when the Owner denies, then the app is told so", async (state) => {
    const { f } = await fermataIn(state);
    expect(errorOf(await answer(f, await linkFor(f), "deny"))).toBe("access_denied");
    expect(await spent()).toBe(1);
  });
});

describe("given no authenticator is set up", () => {
  it("when the Owner opens or approves a link for a Private Scope, then the app is refused as before", async () => {
    const { f } = await fermataIn("none set up");
    const l = await linkFor(f);
    expect(errorOf(await open(f, l))).toBe("access_denied");
    expect(errorOf(await answer(f, l, "approve", PLAIN))).toBe("access_denied");
    expect(await rows("pending_owner_grants")).toEqual([]);
  });
});

describe("given an approval of the Owner's link", () => {
  it("then the authenticator is read once, and that answer holds the request", async () => {
    const { f, seen } = await fermataIn("ready");
    const l = await linkFor(f);
    seen.count = 0;
    expect(heldCookie(await answer(f, l, "approve"))).not.toBeNull();
    expect(seen.count).toBe(1);
  });

  it("pressed twice at once, then one request is held and the other press finds the link used", async () => {
    const { f } = await fermataIn("ready");
    const l = await linkFor(f);
    const both = await Promise.all([answer(f, l, "approve"), answer(f, l, "approve")]);
    expect(both.filter((r) => heldCookie(r) !== null)).toHaveLength(1);
    expect(both.filter((r) => heldCookie(r) === null).map((r) => r.status)).toEqual([410]);
    expect(await rows("pending_owner_grants")).toHaveLength(1);
  });
});

describe("given a Visitor's sign-in while the authenticator can't be read", () => {
  it("then it is never read, the page shows and the approval completes", async () => {
    const { f, seen } = await fermataIn("a failed read", VISITOR_EMAIL);
    const l = await linkFor(f, VISITOR_EMAIL, "fugue:read fugue:write");
    expect((await open(f, l)).status).toBe(200);
    expect(f.client.codeFrom(await answer(f, l, "approve", PLAIN))).not.toBeNull();
    expect(seen.count).toBe(0);
  });
});

describe("security: given a request waiting for the Owner's code, when the authenticator can't be read", () => {
  it("then the code page says to try again, no guess is counted, and the same request and cookie work afterwards", async () => {
    const { f, fail, recover } = await fermataIn("ready");
    const cookie = heldCookie(await answer(f, await linkFor(f), "approve"));
    if (cookie === null) throw new Error("not held");
    const bytes = decodeOwnerTotpSecret(SECRET);
    if (bytes === null) throw new Error("fixture secret");
    const code = await waitingForm(f, cookie, await codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000)));
    fail();
    const { result, lines } = await captured(() => form(f, "/oauth/owner-grant", cookie, code));
    await expectTryAgain(result);
    expect(lines.some((x) => x.includes("owner_totp_unavailable"))).toBe(true);
    // The one from the approval, which was wrong.
    expect(await rows("owner_code_failures")).toHaveLength(1);
    expect((await rows("pending_owner_grants"))[0]?.["ended_at"]).toBeNull();
    recover();
    expect(f.client.codeFrom(await form(f, "/oauth/owner-grant", cookie, code))).not.toBeNull();
  });
});
