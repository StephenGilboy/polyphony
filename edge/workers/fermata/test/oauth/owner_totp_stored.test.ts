// FER-0012 PR 1 (D-374): Fermata can hold the Owner's TOTP secret. With no
// Authenticator enrolment the deploy's OWNER_TOTP_SECRET checks codes as
// before; a Live enrolment made over the current deploy secret takes over;
// a newer deploy secret (the bootstrap reset) outranks it; a Live
// enrolment that can't be unsealed fails closed. The enrolment rows are
// written here by hand: PR 2b adds the page that makes them. On real
// local D1 and KV.
import { TEST_REDIRECT_URI, pkce } from "@polyphony/testkit/fermata/client";
import { describe, expect, it } from "vitest";
import * as totpModule from "../../src/shell/owner_grant/totp.ts";
import { OWNER_GRANT_COOKIE } from "../../src/domain/owner_grant/pending.ts";
import { deployFingerprint, ownerTotpSealKeyFrom, sealOwnerTotp, unsealOwnerTotp } from "../../src/shell/owner_grant/sealed.ts";
import { codeAt, decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { identityOf } from "../fixtures/config.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { db, fermataFor, holdClockPerTest, registered, rows } from "./harness.ts";

freshStorePerTest();
holdClockPerTest();

// Synthetic base32 TOTP secrets for these tests only (160 bits each), never anyone's.
const DEPLOY_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OLD_DEPLOY_SECRET = ["MFRGGZDFMZTWQ2LK", "MFRGGZDFMZTWQ2LK"].join("");
const STORED_SECRET = Uint8Array.from({ length: 20 }, (_, i) => (i * 7 + 3) & 0xff);
// Synthetic 32-byte seal keys in base64url, for these tests only.
const SEAL_KEY = ["QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNk", "ZWY"].join("");
const OTHER_SEAL_KEY = ["enl4d3Z1dHNycXBvbm1sa2ppaGdmZWRjYmFaWVhX", "VlU"].join("");
const OWNER_EMAIL = identityOf("staging").ownerEmail;
const OWNER = identityOf("staging").ownerSubjectId;
const SESSION_REF = "a".repeat(64);
const ENROLMENT_ID = "0123456789abcdef0123456789abcdef";

type F = ReturnType<typeof fermataFor>;

async function deployCode(secret = DEPLOY_SECRET, offset = 0): Promise<string> {
  const bytes = decodeOwnerTotpSecret(secret);
  if (bytes === null) throw new Error("fixture secret");
  return codeAt(await totpKey(bytes), Math.floor(Date.now() / 30_000) + offset);
}

async function storedCode(offset = 0): Promise<string> {
  return codeAt(await totpKey(Uint8Array.from(STORED_SECRET)), Math.floor(Date.now() / 30_000) + offset);
}

/** Writes a Live enrolment of STORED_SECRET, sealed under `sealKey`, over the deploy secret `over`. */
async function liveEnrolment(opts: { over: string; sealKey?: string }): Promise<void> {
  const key = await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: opts.sealKey ?? SEAL_KEY });
  const bytes = decodeOwnerTotpSecret(opts.over);
  if (key === null || bytes === null) throw new Error("fixture key");
  const sealed = await sealOwnerTotp(key, Uint8Array.from(STORED_SECRET), { owner: OWNER, enrolmentId: ENROLMENT_ID });
  const now = Math.floor(Date.now() / 1000) - 60;
  await db
    .prepare(
      "INSERT INTO owner_totp_enrolments (enrolment_id, owner_subject, session_ref, began_with, sealed, iv, replaces_fp, created_at) VALUES (?1, ?2, ?3, 'backup', ?4, ?5, ?6, ?7)",
    )
    .bind(ENROLMENT_ID, OWNER, SESSION_REF, sealed.sealed, sealed.iv, await deployFingerprint(bytes), now)
    .run();
  await db.prepare("UPDATE owner_totp_enrolments SET confirmed_at = ?2 WHERE enrolment_id = ?1").bind(ENROLMENT_ID, now + 1).run();
}

function owner(over: Record<string, unknown> = { OWNER_TOTP_SECRET: DEPLOY_SECRET, OWNER_TOTP_KEY: SEAL_KEY }): F {
  return fermataFor({ email: OWNER_EMAIL, over });
}

const cookieValue = (r: Response): string | null => {
  const c = r.headers.getSetCookie().find((s) => s.startsWith(`${OWNER_GRANT_COOKIE}=`));
  return c === undefined ? null : (c.split(";")[0]?.slice(OWNER_GRANT_COOKIE.length + 1) ?? null);
};

/** Asks for a Private scope as the Owner: the authorize answer and the held pending's cookie, if any. */
async function ask(f: F): Promise<{ r: Response; cookie: string | null }> {
  const clientId = await registered(f);
  const { challenge } = await pkce();
  const r = await f.client.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, scope: "fugue:write" });
  return { r, cookie: cookieValue(r) };
}

function post(f: F, cookie: string, code: string): Promise<Response> {
  return f.send(
    new Request(`${f.origin}/oauth/owner-grant`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: `${OWNER_GRANT_COOKIE}=${cookie}`, origin: f.origin },
      body: new URLSearchParams({ code }).toString(),
    }),
  );
}

const released = (f: F, r: Response) => f.client.codeFrom(r) !== null;
const denied = (r: Response) => r.status === 302 && new URL(r.headers.get("location") ?? "").searchParams.get("error") === "access_denied";

describe("given no Authenticator enrolment", () => {
  it("when an Owner code is checked, then the deploy's OWNER_TOTP_SECRET checks it exactly as before", async () => {
    const f = owner();
    const { cookie } = await ask(f);
    if (cookie === null) throw new Error("not held");
    expect(released(f, await post(f, cookie, await deployCode()))).toBe(true);
  });
});

describe("given a Live enrolment made over the current deploy secret", () => {
  it("when a code from the deploy secret is entered, then it is refused, and a code from the enrolment releases", async () => {
    await liveEnrolment({ over: DEPLOY_SECRET });
    const f = owner();
    const { cookie } = await ask(f);
    if (cookie === null) throw new Error("not held");
    const refused = await post(f, cookie, await deployCode());
    expect(released(f, refused)).toBe(false);
    expect((await rows("audit_log")).map((e) => e.event)).toContain("owner_totp_failed");
    // The next step, so the release isn't a replay of a step already counted.
    expect(released(f, await post(f, cookie, await storedCode(1)))).toBe(true);
  });
});

describe("given a Live enrolment made over an older deploy secret", () => {
  it("when a code from the current deploy secret is entered, then it releases (the bootstrap reset outranks)", async () => {
    await liveEnrolment({ over: OLD_DEPLOY_SECRET });
    const f = owner();
    const { cookie } = await ask(f);
    if (cookie === null) throw new Error("not held");
    expect(released(f, await post(f, cookie, await deployCode()))).toBe(true);
  });
});

describe("given a Live enrolment over the current deploy secret that can't be unsealed", () => {
  for (const [what, over] of [
    ["OWNER_TOTP_KEY is absent", { OWNER_TOTP_SECRET: DEPLOY_SECRET }],
    ["OWNER_TOTP_KEY is malformed", { OWNER_TOTP_SECRET: DEPLOY_SECRET, OWNER_TOTP_KEY: "short" }],
    ["OWNER_TOTP_KEY is another key", { OWNER_TOTP_SECRET: DEPLOY_SECRET, OWNER_TOTP_KEY: OTHER_SEAL_KEY }],
  ] as const) {
    it(`when ${what}, then Private scopes are refused and nothing is held`, async () => {
      await liveEnrolment({ over: DEPLOY_SECRET });
      const { r, cookie } = await ask(owner(over));
      expect(denied(r)).toBe(true);
      expect(cookie).toBeNull();
      expect(await rows("pending_owner_grants")).toEqual([]);
    });
  }

  it("security: no code releases, not even the old deploy secret's", async () => {
    // Held while the key works, then the key is lost before the code arrives.
    await liveEnrolment({ over: DEPLOY_SECRET });
    const { cookie } = await ask(owner());
    if (cookie === null) throw new Error("not held");
    const lost = owner({ OWNER_TOTP_SECRET: DEPLOY_SECRET });
    for (const code of [await deployCode(), await storedCode()]) expect(released(lost, await post(lost, cookie, code))).toBe(false);
  });
});

describe("security: the sealed secret", () => {
  it("round-trips only under the same key, Owner and enrolment", async () => {
    const key = await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: SEAL_KEY });
    const other = await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: OTHER_SEAL_KEY });
    if (key === null || other === null) throw new Error("fixture key");
    const aad = { owner: OWNER, enrolmentId: ENROLMENT_ID };
    const s = await sealOwnerTotp(key, Uint8Array.from(STORED_SECRET), aad);
    expect(await unsealOwnerTotp(key, s, aad)).toEqual(Uint8Array.from(STORED_SECRET));
    expect(await unsealOwnerTotp(other, s, aad)).toBeNull();
    expect(await unsealOwnerTotp(key, s, { ...aad, enrolmentId: "f".repeat(32) })).toBeNull();
    expect(await unsealOwnerTotp(key, s, { ...aad, owner: "B".repeat(43) })).toBeNull();
  });

  it("is not the secret, in any encoding, and two seals of one secret differ", async () => {
    const key = await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: SEAL_KEY });
    if (key === null) throw new Error("fixture key");
    const aad = { owner: OWNER, enrolmentId: ENROLMENT_ID };
    const a = await sealOwnerTotp(key, Uint8Array.from(STORED_SECRET), aad);
    const b = await sealOwnerTotp(key, Uint8Array.from(STORED_SECRET), aad);
    expect(a.sealed).not.toBe(b.sealed);
    expect(a.iv).not.toBe(b.iv);
    // The stored text never holds the secret's base64url, and its bytes never hold the secret's bytes.
    const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(a.sealed).not.toContain(b64url(Uint8Array.from(STORED_SECRET)).slice(0, 16));
    const raw = Uint8Array.from(atob(a.sealed.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const needle = Array.from(STORED_SECRET.slice(0, 8)).join(",");
    expect(Array.from(raw).join(",")).not.toContain(needle);
  });

  it("a key that is absent or not 32 bytes of base64url is no key", async () => {
    for (const v of [undefined, "", "short", `${SEAL_KEY}A`, SEAL_KEY.replace(/.$/, "B")]) expect(await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: v })).toBeNull();
  });

  it("the deploy secret is read only through the resolver: the old env-only reader is gone", () => {
    expect("ownerTotpKeyFrom" in totpModule).toBe(false);
  });
});

describe("migration 0013: enrolment rows", () => {
  const insert = (id: string, over: Record<string, unknown> = {}) => {
    const r = { owner: OWNER, ref: SESSION_REF, began: "totp", sealed: "A".repeat(48), iv: "B".repeat(16), fp: "c".repeat(64), at: 1_000, ...over };
    return db
      .prepare("INSERT INTO owner_totp_enrolments (enrolment_id, owner_subject, session_ref, began_with, sealed, iv, replaces_fp, created_at, confirmed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
      .bind(id, r.owner, r.ref, r.began, r.sealed, r.iv, r.fp, r.at, (over.confirmed as number | undefined) ?? null)
      .run();
  };
  const id = (n: number) => n.toString(16).padStart(32, "0");

  it("refuses a row that is malformed, or born confirmed", async () => {
    for (const bad of [{ began: "email" }, { ref: "x" }, { sealed: "A" }, { fp: "C".repeat(64) }, { owner: "short" }, { confirmed: 1_001 }]) {
      await expect(insert(id(1), bad)).rejects.toThrow();
    }
  });

  it("is confirmed once, replaced once, never deleted, and nothing else changes", async () => {
    await insert(id(2));
    const set = (sql: string) => db.prepare(`UPDATE owner_totp_enrolments SET ${sql} WHERE enrolment_id = ?1`).bind(id(2)).run();
    for (const s of ["session_ref = '" + "b".repeat(64) + "'", "began_with = 'backup'", "sealed = '" + "C".repeat(48) + "'", "replaces_fp = '" + "d".repeat(64) + "'", "created_at = 2"]) {
      await expect(set(s)).rejects.toThrow();
    }
    await expect(set("replaced_at = 1002")).rejects.toThrow();
    await set("confirmed_at = 1001");
    await expect(set("confirmed_at = 1005")).rejects.toThrow();
    await set("replaced_at = 1002");
    await expect(set("replaced_at = 1009")).rejects.toThrow();
    await expect(db.prepare("DELETE FROM owner_totp_enrolments").run()).rejects.toThrow();
  });

  it("holds at most one Live enrolment per Owner", async () => {
    await insert(id(3));
    await insert(id(4));
    await db.prepare("UPDATE owner_totp_enrolments SET confirmed_at = 1001 WHERE enrolment_id = ?1").bind(id(3)).run();
    await expect(db.prepare("UPDATE owner_totp_enrolments SET confirmed_at = 1001 WHERE enrolment_id = ?1").bind(id(4)).run()).rejects.toThrow();
  });
});
