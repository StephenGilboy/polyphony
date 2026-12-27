// FER-0013 in the Workers runtime: the Owner's browser session, every
// decision made in WASM.
import {
  OWNER_SESSION_IDLE_SECS,
  OWNER_SESSION_SECS,
  lastSeenDue,
  ownerSessionAlive,
  ownerSessionEndsAt,
  type LockdownRead,
} from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { value } from "./helpers";

const T = 1_800_000_000;
const NEVER: LockdownRead = { newest: null, since: null, mark: null };
const CLEARED: LockdownRead = { newest: "off", since: T, mark: 1 };
const SESSION = { createdAt: T, lastSeen: T, mark: 0 };

describe("the Owner's session from TypeScript", () => {
  it("lives twelve hours at most and one hour unused", () => {
    expect([OWNER_SESSION_SECS, OWNER_SESSION_IDLE_SECS]).toEqual([43_200, 3_600]);
    expect(value(ownerSessionEndsAt(T))).toBe(T + OWNER_SESSION_SECS);
    expect(value(ownerSessionAlive(SESSION, NEVER, T + 3_599))).toBe(true);
    expect(value(ownerSessionAlive(SESSION, NEVER, T + 3_600))).toBe(false);
    expect(value(ownerSessionAlive({ ...SESSION, lastSeen: T + 43_199 }, NEVER, T + 43_200))).toBe(false);
    expect(value(lastSeenDue(T, T + 59))).toBe(false);
    expect(value(lastSeenDue(T, T + 60))).toBe(true);
  });

  it("security: is refused when its start or its last use lies in the future", () => {
    expect(value(ownerSessionAlive({ ...SESSION, createdAt: T + 86_400 }, NEVER, T))).toBe(false);
    expect(value(ownerSessionAlive({ ...SESSION, lastSeen: T + 86_400 }, NEVER, T))).toBe(false);
  });

  it("security: ends at a Lockdown, also after the clear, and when a value is broken", () => {
    expect(value(ownerSessionAlive(SESSION, CLEARED, T + 1))).toBe(false);
    expect(value(ownerSessionAlive({ ...SESSION, mark: 1 }, CLEARED, T + 1))).toBe(true);
    expect(value(ownerSessionAlive({ ...SESSION, mark: 0.5 }, NEVER, T + 1))).toBe(false);
    expect(ownerSessionAlive({ ...SESSION, mark: null as never }, NEVER, T + 1).ok).toBe(false);
  });
});
