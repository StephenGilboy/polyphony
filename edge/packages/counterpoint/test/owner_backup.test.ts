// FER-0008 in the Workers runtime: Counterpoint's backup code rules (D-36)
// reached from TypeScript, every decision made in WASM. The keyed hash and
// the lookup are the shell's (Fermata), so "found" here is what it reports.
import { BACKUP_CODE_CHARS, BACKUP_SET_SIZE, acceptBackup, displayBackupCode, ownerCodeKind } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { value } from "./helpers";

// A synthetic code for these tests only, never anyone's.
const CODE = ["ABCDEFGH", "JKLMNPQR"].join("");

describe("backup code rules from TypeScript", () => {
  it("a set is ten codes of sixteen characters", () => {
    expect(BACKUP_SET_SIZE).toBe(10);
    expect(BACKUP_CODE_CHARS).toBe(16);
  });

  it("tells a TOTP code from a backup code, normalising case, spaces and hyphens, and refuses the rest", () => {
    expect(value(ownerCodeKind("123456"))).toEqual({ kind: "Totp" });
    expect(value(ownerCodeKind("abcd-efgh jklm-npqr"))).toEqual({ kind: "Backup", code: CODE });
    for (const bad of ["12345", "ABCDEFGHJKLMNPQ0", "ＡBCDEFGHJKLMNPQR", "ABCD EFGHJKLMNPQR", ""]) expect(value(ownerCodeKind(bad))).toEqual({ kind: "Malformed" });
  });

  it("shows a code in four groups of four, and nothing for what isn't one", () => {
    expect(value(displayBackupCode(CODE))).toBe("ABCD-EFGH-JKLM-NPQR");
    expect(value(displayBackupCode("nope"))).toBeNull();
  });

  it("releases an unspent code, refuses a spent one as a replay, and shares the lockout's edges", () => {
    expect(value(acceptBackup("Unspent", 4))).toEqual({ kind: "Release" });
    expect(value(acceptBackup("Spent", 0))).toEqual({ kind: "Refuse", spent_reuse: true });
    expect(value(acceptBackup("Unknown", 3))).toEqual({ kind: "Refuse", spent_reuse: false });
    expect(value(acceptBackup("Unknown", 4))).toEqual({ kind: "Deny", spent_reuse: false });
    expect(value(acceptBackup("Unspent", 5))).toEqual({ kind: "Locked" });
  });

  it("security: a name the rules don't know is never a release", () => {
    expect(value(acceptBackup("unspent" as never, 0))).toEqual({ kind: "Refuse", spent_reuse: false });
  });
});
