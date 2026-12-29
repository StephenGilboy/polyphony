// FER-0019 in the Workers runtime: what an Owner code can't do without a code
// from the Owner's inbox, every decision made in WASM.
import {
  INBOX_CODE_CHARS,
  MAX_INBOX_MAILS,
  MAX_INBOX_TRIES,
  type LockdownRead,
  type OwnerCodeUse,
  displayInboxCode,
  heldRequestState,
  inboxTry,
  needsInbox,
  normaliseInboxCode,
  ownerProof,
  requestBegan,
} from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { errorOf, value } from "./helpers";

const T = 1_800_000_000;
const FP = "0123456789abcdef".repeat(4);
const NEVER: LockdownRead = { newest: null, since: null, mark: null };
const ROW = { createdAt: T, used: false, tries: 0, mark: 0, fingerprint: FP };

describe("the mailed code from TypeScript", () => {
  it("is needed for a new authenticator and new backup codes, and for no other use", () => {
    expect(value(needsInbox("new_authenticator"))).toBe("authenticator");
    expect(value(needsInbox("new_backup_codes"))).toBe("backup_codes");
    for (const use of ["owner_step", "release_grant", "switch_lockdown", "confirm_authenticator", { confirm: "lessons_review" }] as const) expect(value(needsInbox(use))).toBeNull();
  });

  it("refuses a use, a kind, a purpose or a way it began that the lists don't hold", () => {
    for (const bad of ["new_passkey", "confirm", "", { confirm: "other" }, {}, null, 7]) expect(errorOf(needsInbox(bad as OwnerCodeUse))).toBeDefined();
    expect(value(ownerProof("backup_codes"))).toBe("backup_codes");
    expect(errorOf(ownerProof("passkey"))).toBeDefined();
    for (const known of ["totp", "backup"]) expect(value(requestBegan(known))).toBe(known);
    for (const bad of ["passkey", "Backup", "", 7]) expect(errorOf(requestBegan(bad as string))).toBeDefined();
  });

  it("keeps a request open for ten minutes, until Lockdown is pressed or the deploy secret changes", () => {
    expect(value(heldRequestState(ROW, FP, NEVER, T + 599))).toBe("Open");
    expect(value(heldRequestState(ROW, FP, NEVER, T + 600))).toBe("Expired");
    expect(value(heldRequestState({ ...ROW, used: true }, FP, NEVER, T))).toBe("Used");
    expect(value(heldRequestState({ ...ROW, tries: MAX_INBOX_TRIES }, FP, NEVER, T))).toBe("NoTriesLeft");
    for (const newest of ["on", "off"] as const) {
      expect(value(heldRequestState(ROW, FP, { newest, since: T, mark: 1 }, T))).toBe("LockedSince");
      expect(value(heldRequestState({ ...ROW, mark: 1 }, FP, { newest, since: T, mark: 1 }, T))).toBe("Open");
    }
    expect(value(heldRequestState(ROW, "f".repeat(64), NEVER, T))).toBe("Outranked");
    expect(value(heldRequestState(ROW, undefined, NEVER, T))).toBe("Outranked");
    expect(value(heldRequestState({ ...ROW, tries: 0.5 }, FP, NEVER, T))).toBe("Used");
  });

  it("counts five tries, the fifth included", () => {
    expect(MAX_INBOX_TRIES).toBe(5);
    expect(MAX_INBOX_MAILS).toBe(3);
    expect(value(inboxTry(1, false))).toEqual({ kind: "Wrong", left: 4 });
    expect(value(inboxTry(5, true))).toEqual({ kind: "Make" });
    expect(value(inboxTry(5, false))).toEqual({ kind: "End" });
    expect(value(inboxTry(6, true))).toEqual({ kind: "End" });
  });

  it("reads a code however it is typed, and nothing else as one", () => {
    expect(INBOX_CODE_CHARS).toBe(8);
    expect(value(displayInboxCode("ABCD2345"))).toBe("ABCD-2345");
    expect(value(normaliseInboxCode(" abcd-2345 "))).toBe("ABCD2345");
    for (const bad of ["123456", "ABCD-EFGH-JKLM-NPQR", ""]) expect(value(normaliseInboxCode(bad))).toBeNull();
  });
});
