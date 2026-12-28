// FER-0013 in the Workers runtime: the Owner's browser session and what an
// Owner code on a page confirms, every decision made in WASM.
import {
  OWNER_SESSION_IDLE_SECS,
  OWNER_SESSION_SECS,
  checkConfirmation,
  confirmStep,
  lastSeenDue,
  ownerSessionAlive,
  ownerSessionEndsAt,
  useStep,
  type LockdownRead,
} from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { value } from "./helpers";

const T = 1_800_000_000;
const DIGEST = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const NEVER: LockdownRead = { newest: null, since: null, mark: null };
const CLEARED: LockdownRead = { newest: "off", since: T, mark: 1 };
const SESSION = { createdAt: T, lastSeen: T, mark: 0 };
const OPEN = { kind: "lessons_review", openedAt: T, confirmedAt: null, usedAt: null };
const CONFIRMED = { ...OPEN, confirmedAt: T };
const COUNTS = { publish: 7, for_everyone: 6, turn_down: 2 };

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

describe("a Confirmation from TypeScript", () => {
  it("says what will happen in fixed words, and where it returns to", () => {
    expect(value(checkConfirmation("lessons_review", DIGEST, COUNTS))).toEqual({
      sentence: "Publish 7 Lessons, 6 of them for everyone. Turn down 2.",
      return_path: "/your/lessons/done",
    });
  });

  it("security: opens nothing for another kind, a digest that isn't one, or counts that aren't the kind's own", () => {
    expect(checkConfirmation("lessons", DIGEST, COUNTS).ok).toBe(false);
    expect(checkConfirmation("lessons_review", "abc", COUNTS).ok).toBe(false);
    for (const counts of [{ ...COUNTS, note: 1 }, { publish: 1 }, [7, 6, 2], null, undefined, "\ud800", { ...COUNTS, publish: Number.NaN }]) {
      expect(checkConfirmation("lessons_review", DIGEST, counts as never).ok).toBe(false);
    }
  });

  it("takes a code while open, answers a second press, and is used once", () => {
    expect(value(confirmStep(OPEN, true, T))).toBe("Go");
    expect(value(confirmStep(CONFIRMED, true, T))).toBe("Already");
    expect(value(useStep(CONFIRMED, "lessons_review", true, T))).toBe("Go");
    expect(value(useStep({ ...CONFIRMED, usedAt: T }, "lessons_review", true, T))).toBe("Refused");
  });

  it("security: is refused unconfirmed, late, as another kind or without its session", () => {
    expect(value(useStep(OPEN, "lessons_review", true, T))).toBe("Refused");
    expect(value(useStep(CONFIRMED, "lessons_review", true, T + 600))).toBe("Refused");
    expect(value(useStep(CONFIRMED, "other", true, T))).toBe("Refused");
    expect(value(useStep(CONFIRMED, "lessons_review", false, T))).toBe("Refused");
    expect(value(confirmStep(OPEN, false, T))).toBe("Refused");
  });
});
