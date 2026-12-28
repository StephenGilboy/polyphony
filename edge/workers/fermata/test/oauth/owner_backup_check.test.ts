// FER-0008 PR 2 (D-36): a backup code is one more kind of Owner code. It
// goes through the same check as a TOTP code: the same reservation, the
// same hourly lockout (failures of either kind count together) and the same
// commit. Its keyed hash is looked up in the Owner's live set only when the
// guess may be evaluated; without the pepper nothing is ever found. On real
// local D1.
import { describe, expect, it } from "vitest";
import { ownerBackupKeyFrom, backupCodeHash } from "../../src/shell/owner_grant/backup.ts";
import { checkOwnerCode } from "../../src/shell/owner_grant/check.ts";
import { decodeOwnerTotpSecret, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { commitOwnerCode } from "../../src/shell/storage/index.ts";
import { db, freshStorePerTest, rows, subjectId } from "../storage/fixtures.ts";

freshStorePerTest();

// Synthetic secrets for these tests only, never anyone's.
const FIXTURE_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const FIXTURE_PEPPER = "c".repeat(43);
const OTHER_PEPPER = "d".repeat(42) + "A";
const CODES = ["ABCDEFGHJKLMNPQR", "QRSTUVWXYZ234567"] as const;
const OWNER = subjectId("Owner");
const NOW = 2_000_000_000;
let n = 0;
const nextGuess = () => (++n).toString(16).padStart(32, "0");

async function totp() {
  const bytes = decodeOwnerTotpSecret(FIXTURE_TOTP);
  if (bytes === null) throw new Error("fixture secret refused");
  return totpKey(bytes);
}

async function pepper(value = FIXTURE_PEPPER): Promise<CryptoKey> {
  const k = await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: value });
  if (k === null) throw new Error("fixture pepper refused");
  return k;
}

/** A live set for the Owner holding CODES' hashes under the fixture pepper. */
async function liveSet(): Promise<void> {
  const k = await pepper();
  await db.prepare("INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES (?1, ?2, ?3)").bind("e".repeat(32), OWNER, NOW - 60).run();
  for (const c of CODES) await db.prepare("INSERT INTO owner_backup_codes (code_hash, set_id) VALUES (?1, ?2)").bind(await backupCodeHash(k, c), "e".repeat(32)).run();
}

const check = async (code: string, backupKey: CryptoKey | null = null, now = NOW) => checkOwnerCode(db, { use: "owner_step", key: await totp(), backupKey: backupKey ?? (await pepper()), owner: OWNER, code, now, guessId: nextGuess() });
const failures = async () => (await rows("audit_log")).filter((e) => e["event"] === "owner_totp_failed").length;

describe("given the Owner's live backup set, when a backup code is entered", () => {
  it("then it releases however it is typed (case, spaces, hyphens), naming the code's hash to spend, and nothing is written yet", async () => {
    await liveSet();
    const hashOf = await backupCodeHash(await pepper(), CODES[0]);
    for (const typed of ["ABCD-EFGH-JKLM-NPQR", "abcd efgh jklm npqr", "abcdEFGHjklmNPQR"]) {
      expect(await check(typed)).toMatchObject({ kind: "Release", spend: { backup: hashOf, now: NOW } });
    }
    expect(await failures()).toBe(0);
    expect((await rows("owner_backup_codes")).every((c) => c["spent_at"] === null)).toBe(true);
  });

  it("then once its release is committed, the same code is refused, counted, marked as spent reuse, and writes owner_totp_failed", async () => {
    await liveSet();
    const r = await check("ABCD-EFGH-JKLM-NPQR");
    if (r.kind !== "Release") throw new Error(r.kind);
    expect(await commitOwnerCode(db, { owner: OWNER, guessId: r.guessId, spend: r.spend })).toEqual({ ok: true, value: true });
    expect(await check("ABCD-EFGH-JKLM-NPQR", null, NOW + 1)).toEqual({ kind: "Refuse", spentReuse: true });
    expect(await failures()).toBe(1);
    expect(await check("QRST-UVWX-YZ23-4567", null, NOW + 2)).toMatchObject({ kind: "Release" });
  });

  it("then a well-formed code that isn't in the set is refused and counted, with no spent reuse", async () => {
    await liveSet();
    expect(await check("ZZZZ-ZZZZ-ZZZZ-ZZZZ")).toEqual({ kind: "Refuse", spentReuse: false });
    expect(await rows("owner_code_failures")).toHaveLength(1);
  });
});

describe("security: backup codes fail closed", () => {
  it("given no pepper, or another pepper, then a code in the set is refused and still counts", async () => {
    await liveSet();
    const none = await checkOwnerCode(db, { use: "owner_step", key: await totp(), backupKey: null, owner: OWNER, code: CODES[0], now: NOW, guessId: nextGuess() });
    expect(none).toEqual({ kind: "Refuse", spentReuse: false });
    expect(await check(CODES[0], await pepper(OTHER_PEPPER))).toEqual({ kind: "Refuse", spentReuse: false });
    expect(await rows("owner_code_failures")).toHaveLength(2);
  });

  it("given a malformed pepper, then no key is made", async () => {
    for (const bad of [undefined, "", "c".repeat(42), "c".repeat(44), `${"c".repeat(42)}B`, 7]) expect(await ownerBackupKeyFrom({ OWNER_BACKUP_PEPPER: bad })).toBeNull();
  });

  it("given four wrong TOTP codes this hour, then a wrong backup code is the fifth failure and denies, and a right one after it is locked out and never looked up", async () => {
    await liveSet();
    for (let i = 0; i < 4; i++) expect(await check("000000", null, NOW + i)).toMatchObject({ kind: "Refuse" });
    expect(await check("ZZZZ-ZZZZ-ZZZZ-ZZZZ", null, NOW + 5)).toEqual({ kind: "Deny", spentReuse: false });
    expect(await check(CODES[0], null, NOW + 6)).toEqual({ kind: "Locked" });
    expect((await rows("owner_backup_codes")).every((c) => c["spent_at"] === null)).toBe(true);
  });

  it("given four wrong backup codes this hour, then a wrong TOTP code denies: one count for every kind", async () => {
    await liveSet();
    for (let i = 0; i < 4; i++) expect(await check("ZZZZ-ZZZZ-ZZZZ-ZZZZ", null, NOW + i)).toMatchObject({ kind: "Refuse" });
    expect(await check("000000", null, NOW + 5)).toEqual({ kind: "Deny", spentReuse: false });
  });

  it("given anything neither kind (a spaced TOTP code, full-width letters, 15 characters), then it is refused and counted like a wrong code", async () => {
    await liveSet();
    for (const bad of ["123 456", "ＡＢＣＤ-EFGH-JKLM-NPQR", "ABCD-EFGH-JKLM-NPQ"]) expect(await check(bad)).toEqual({ kind: "Refuse", spentReuse: false });
    expect(await rows("owner_code_failures")).toHaveLength(3);
  });
});
