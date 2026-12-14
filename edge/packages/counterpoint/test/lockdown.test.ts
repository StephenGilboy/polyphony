// FER-0009 in the Workers runtime: Lockdown's rules (D-37) reached from
// TypeScript, every decision made in WASM. Fermata reads the rows; what it
// passes here is the newest row's state and the newest `on` row.
import { grantAlive, lockdownAllows, lockdownMark, lockdownState, mayGrant, switchLockdown, type LockdownRead } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { value } from "./helpers";

const SINCE = 1_800_000_000;
const NEVER: LockdownRead = { newest: null, since: null, mark: null };
const ON: LockdownRead = { newest: "on", since: SINCE, mark: 3 };
const OFF: LockdownRead = { newest: "off", since: SINCE, mark: 3 };

describe("Lockdown rules from TypeScript", () => {
  it("reads the rows as Never, On or Off", () => {
    expect(value(lockdownState(NEVER))).toEqual({ kind: "Never" });
    expect(value(lockdownState(ON))).toEqual({ kind: "On", since: SINCE, mark: 3 });
    expect(value(lockdownState(OFF))).toEqual({ kind: "Off", since: SINCE, mark: 3 });
  });

  it("refuses what issues while on, and always lets the Grants page and the Owner's controls through", () => {
    for (const r of ["McpCall", "Authorize", "Token", "Register", "OAuthSignInLink", "OwnerHoldRelease"] as const) {
      expect(value(lockdownAllows(ON, r))).toBe("Locked");
      expect(value(lockdownAllows(OFF, r))).toBe("Allow");
    }
    for (const r of ["GrantsLink", "GrantsPage", "GrantsRevoke", "OwnerStep", "BackupSet", "Clear", "Panic"] as const) expect(value(lockdownAllows(ON, r))).toBe("Allow");
  });

  it("security: a Grant from before a Lockdown never works again, the press's own second included", () => {
    expect(value(grantAlive(OFF, SINCE))).toBe(false);
    expect(value(grantAlive(OFF, SINCE + 1))).toBe(true);
    expect(value(grantAlive(ON, SINCE + 1))).toBe(false);
  });

  it("security: work begun before a Lockdown never makes a Grant after the clear", () => {
    expect(value(lockdownMark(NEVER))).toBe(0);
    expect(value(lockdownMark(ON))).toBeNull();
    expect(value(mayGrant(OFF, 0))).toBe(false);
    expect(value(mayGrant(OFF, 3))).toBe(true);
  });

  it("a press while on or a clear while off changes nothing", () => {
    expect(value(switchLockdown(OFF, true))).toBe("Write");
    expect(value(switchLockdown(ON, true))).toBe("Unchanged");
    expect(value(switchLockdown(ON, false))).toBe("Write");
  });

  it("security: rows that disagree, a name the rules don't know or a broken number fail closed", () => {
    const broken: LockdownRead = { newest: "on", since: null, mark: null };
    expect(value(lockdownState(broken))).toEqual({ kind: "Unknown" });
    expect(value(lockdownAllows(broken, "Token"))).toBe("Locked");
    expect(value(lockdownAllows(OFF, "token" as never))).toBe("Allow");
    expect(value(lockdownAllows(ON, "token" as never))).toBe("Locked");
    expect(value(lockdownState({ newest: "maybe" as never, since: SINCE, mark: 3 }))).toEqual({ kind: "Unknown" });
    expect(value(lockdownState({ newest: "off", since: 1.5, mark: 3 }))).toEqual({ kind: "Unknown" });
    expect(value(grantAlive(OFF, -1))).toBe(false);
  });
});
