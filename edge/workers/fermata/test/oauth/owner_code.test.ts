// FER-0007 PR 2: the Owner code check, reusable by the hold's release
// (PR 3b), the Owner's all-Grants view (D-326) and backup codes (FER-0008).
// The TOTP itself is RFC 6238's HMAC-SHA-1 with 30-second steps; the rules
// (window, replay, lockout) are Counterpoint's. On real local D1.
import { describe, expect, it } from "vitest";
import { checkOwnerCode } from "../../src/shell/owner_grant/check.ts";
import { codeAt, decodeOwnerTotpSecret, matchStep, totpKey } from "../../src/shell/owner_grant/totp.ts";
import { commitOwnerCode } from "../../src/shell/storage/index.ts";
import { db, freshStorePerTest, rows, subjectId } from "../storage/fixtures.ts";

freshStorePerTest();

// RFC 6238 Appendix B's SHA-1 seed, ASCII "12345678901234567890".
const RFC_SEED = new TextEncoder().encode(["1234567890", "1234567890"].join(""));
// A synthetic base32 secret for these tests only (160 bits), never anyone's.
const FIXTURE_SECRET = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const OWNER = subjectId("Owner");
const NOW = 2_000_000_000;
const STEP = Math.floor(NOW / 30);
let n = 0;
const nextGuess = () => (++n).toString(16).padStart(32, "0");

async function key() {
  const bytes = decodeOwnerTotpSecret(FIXTURE_SECRET);
  if (bytes === null) throw new Error("fixture secret refused");
  return totpKey(bytes);
}

const check = async (code: string, now = NOW) => checkOwnerCode(db, { use: "owner_step", key: await key(), backupKey: null, owner: OWNER, code, now, guessId: nextGuess() });

describe("what a right code may do", () => {
  it("security: Given a right code for a new authenticator or new backup codes, then the check answers Held with the proof it would make, never Release; and a use nobody lists fails before a guess is counted", async () => {
    const ask = async (use: Parameters<typeof checkOwnerCode>[1]["use"], at: number) => checkOwnerCode(db, { use, key: await key(), backupKey: null, owner: OWNER, code: await codeAt(await key(), Math.floor(at / 30)), now: at, guessId: nextGuess() });
    expect(await ask("new_authenticator", NOW)).toMatchObject({ kind: "Held", proof: "authenticator" });
    expect(await ask("new_backup_codes", NOW)).toMatchObject({ kind: "Held", proof: "backup_codes" });
    expect(await ask("confirm_authenticator", NOW)).toMatchObject({ kind: "Release" });
    const before = (await rows("owner_code_failures")).length;
    expect(await ask("passkey" as never, NOW)).toEqual({ kind: "failed" });
    expect(await rows("owner_code_failures")).toHaveLength(before);
  });
});

describe("the TOTP code", () => {
  it("matches RFC 6238's SHA-1 vectors (6 digits, the RFC's 8 taken mod 10^6)", async () => {
    const k = await totpKey(RFC_SEED);
    const vectors: [number, string][] = [
      [59, "287082"],
      [1_111_111_109, "081804"],
      [1_111_111_111, "050471"],
      [1_234_567_890, "005924"],
      [2_000_000_000, "279037"],
      [20_000_000_000, "353130"],
    ];
    for (const [t, code] of vectors) expect(await codeAt(k, Math.floor(t / 30))).toBe(code);
  });

  it("decodes a base32 secret of at least 128 bits and refuses anything else", () => {
    expect(decodeOwnerTotpSecret(FIXTURE_SECRET)).toEqual(RFC_SEED);
    expect(decodeOwnerTotpSecret(FIXTURE_SECRET.toLowerCase())).toEqual(RFC_SEED);
    expect(decodeOwnerTotpSecret(`${FIXTURE_SECRET}====`)).toEqual(RFC_SEED);
    for (const bad of ["", "GEZDGNBVGY3TQOJQ", `${FIXTURE_SECRET}1`, `${FIXTURE_SECRET.slice(0, -1)}!`, ` ${FIXTURE_SECRET}`]) expect(decodeOwnerTotpSecret(bad)).toBeNull();
    // The 128-bit edge: 24 characters carry 15 bytes and are refused; 26 carry 16.
    expect(decodeOwnerTotpSecret("A".repeat(24))).toBeNull();
    expect(decodeOwnerTotpSecret("A".repeat(26))).toEqual(new Uint8Array(16));
  });

  it("matches only a candidate step's code", async () => {
    const k = await key();
    const steps = [STEP - 1, STEP, STEP + 1];
    expect(await matchStep(k, await codeAt(k, STEP + 1), steps)).toBe(STEP + 1);
    expect(await matchStep(k, await codeAt(k, STEP + 2), steps)).toBeUndefined();
  });
});

describe("checking an Owner code", () => {
  it("given a valid code for the current step, then it releases that step, and once committed the same code is refused", async () => {
    const k = await key();
    const r = await check(await codeAt(k, STEP));
    expect(r).toMatchObject({ kind: "Release", spend: { step: STEP } });
    if (r.kind !== "Release") throw new Error("not released");
    expect(await commitOwnerCode(db, { owner: OWNER, guessId: r.guessId, spend: r.spend })).toEqual({ ok: true, value: true });
    expect(await check(await codeAt(k, STEP))).toEqual({ kind: "Refuse", spentReuse: false });
  });

  it("given a code for the step before or after, then it releases", async () => {
    const k = await key();
    expect(await check(await codeAt(k, STEP - 1))).toMatchObject({ kind: "Release", spend: { step: STEP - 1 } });
    expect(await check(await codeAt(k, STEP + 1))).toMatchObject({ kind: "Release", spend: { step: STEP + 1 } });
  });

  it("given a code from two steps away, then it is refused and owner_totp_failed is in the Audit log", async () => {
    const k = await key();
    expect(await check(await codeAt(k, STEP + 2))).toEqual({ kind: "Refuse", spentReuse: false });
    expect((await rows("audit_log")).map((e) => [e.event, e.subject_id])).toEqual([["owner_totp_failed", OWNER]]);
  });

  it("security: given a malformed code, then it is refused and counts as a failure", async () => {
    for (const bad of [" 123456", "12345", "１２３４５６"]) expect(await check(bad)).toEqual({ kind: "Refuse", spentReuse: false });
    expect(await rows("owner_code_failures")).toHaveLength(3);
  });

  it("security: given 5 wrong codes in the hour, then the 5th is denied and a valid code after it is locked", async () => {
    const k = await key();
    const wrong = await codeAt(k, STEP + 5);
    const got = [];
    for (let i = 0; i < 5; i++) got.push((await check(wrong)).kind);
    expect(got).toEqual(["Refuse", "Refuse", "Refuse", "Refuse", "Deny"]);
    expect(await check(await codeAt(k, STEP))).toEqual({ kind: "Locked" });
    expect(await rows("owner_code_failures")).toHaveLength(5);
    // An hour later the count has moved on.
    expect(await check(await codeAt(k, STEP + 120), NOW + 60 * 60)).toMatchObject({ kind: "Release" });
  });

  it("security: given 20 wrong codes at once, then at most 5 are evaluated and the rest are locked", async () => {
    const wrong = await codeAt(await key(), STEP + 5);
    const all = await Promise.all(Array.from({ length: 20 }, () => check(wrong)));
    const kinds = all.map((r) => r.kind);
    expect(kinds.filter((k) => k === "Refuse" || k === "Deny")).toHaveLength(5);
    expect(kinds.filter((k) => k === "Deny")).toHaveLength(1);
    expect(kinds.filter((k) => k === "Locked")).toHaveLength(15);
  });

  it("security: given the same valid code twice at once, then only one commit consumes it", async () => {
    const code = await codeAt(await key(), STEP);
    const both = await Promise.all([check(code), check(code)]);
    const commits = await Promise.all(both.map((r) => (r.kind === "Release" ? commitOwnerCode(db, { owner: OWNER, guessId: r.guessId, spend: r.spend }) : null)));
    expect(commits.filter((c) => c?.ok === true && c.value)).toHaveLength(1);
  });

  it("security: the code and the secret never reach the Audit log or a reservation", async () => {
    const code = await codeAt(await key(), STEP + 7);
    await check(code);
    const stored = JSON.stringify([await rows("audit_log"), await rows("owner_code_failures")]);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(FIXTURE_SECRET);
  });
});
