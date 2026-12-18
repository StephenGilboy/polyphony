// FER-0007 in the Workers runtime: Counterpoint's Owner code rules (D-34)
// reached from TypeScript, every decision made in WASM. The HMAC is the
// shell's (Fermata), so a "valid code" here is the step the shell matched.
import { acceptCode, alertWindowSince, attemptAllowed, candidateSteps, codeWellFormed, failureWindowStart, ownerTotpSource, pendingExpired } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { errorOf, value } from "./helpers";

// Inside step 58_833_333 (seconds 1_764_999_990..1_765_000_019).
const NOW = 1_765_000_000;
const STEP = Math.floor(NOW / 30);

describe("Owner code rules from TypeScript", () => {
  it("names the step before, the current step and the step after", () => {
    expect(value(candidateSteps(NOW))).toEqual([STEP - 1, STEP, STEP + 1]);
  });

  it("releases a matched step after the last used one, and consumes that step", () => {
    expect(value(acceptCode(STEP + 1, STEP - 1, 0))).toEqual({ kind: "Release", step: STEP + 1 });
    expect(value(acceptCode(STEP, undefined, 4))).toEqual({ kind: "Release", step: STEP });
  });

  it("refuses a replayed step and no match, denies the failure that reaches the limit, and locks after", () => {
    expect(value(acceptCode(STEP, STEP, 0))).toEqual({ kind: "Refuse" });
    expect(value(acceptCode(undefined, undefined, 3))).toEqual({ kind: "Refuse" });
    expect(value(acceptCode(undefined, undefined, 4))).toEqual({ kind: "Deny" });
    expect(value(acceptCode(STEP, undefined, 5))).toEqual({ kind: "Locked" });
    expect(value(acceptCode(STEP, undefined, 1_000))).toEqual({ kind: "Locked" });
  });

  it("evaluates under 5 failures in the hour and locks at 5", () => {
    expect(value(attemptAllowed(4))).toBe("Evaluate");
    expect(value(attemptAllowed(5))).toBe("Locked");
  });

  it("accepts exactly six ASCII digits", () => {
    expect(value(codeWellFormed("012345"))).toBe(true);
    for (const bad of ["12345", "1234567", "123 456", "١٢٣٤٥٦", "１２３４５６", ""]) expect(value(codeWellFormed(bad))).toBe(false);
  });

  it("counts failed codes made in the last hour", () => {
    expect(value(failureWindowStart(NOW))).toBe(NOW - 60 * 60);
    expect(value(failureWindowStart(10))).toBe(0);
  });

  it("keeps an Owner alert window open for 24 hours from the alert that opened it", () => {
    expect(value(alertWindowSince(NOW))).toBe(NOW - 24 * 60 * 60);
    expect(value(alertWindowSince(10))).toBe(0);
    expect(errorOf(alertWindowSince(-1))).toBeDefined();
  });

  it("expires a Pending owner grant at exactly ten minutes", () => {
    expect(value(pendingExpired(NOW, NOW + 599))).toBe(false);
    expect(value(pendingExpired(NOW, NOW + 600))).toBe(true);
  });

  it("refuses a fraction, a negative, a non-number or a time past 2^53 - 1 instead of rounding it", () => {
    expect(errorOf(candidateSteps(NOW + 0.5)).type).toBe("TimeOutOfRange");
    expect(errorOf(acceptCode(-1, undefined, 0)).type).toBe("TimeOutOfRange");
    expect(errorOf(acceptCode(STEP, undefined, 0.5)).type).toBe("TimeOutOfRange");
    expect(errorOf(pendingExpired(NOW, 2 ** 53))).toEqual({ type: "TimeOutOfRange" });
    expect(errorOf(attemptAllowed("4" as unknown as number))).toEqual({ type: "MalformedInput" });
    expect(errorOf(codeWellFormed(123456 as unknown as string))).toEqual({ type: "MalformedInput" });
  });
});

describe("which secret checks Owner codes (FER-0012, D-374)", () => {
  const CURRENT = "0123456789abcdef".repeat(4);
  const OLDER = "fedcba9876543210".repeat(4);

  it("the deploy secret with no Live enrolment, the stored one over the same deploy secret, the deploy one over another", () => {
    expect(value(ownerTotpSource(CURRENT, undefined))).toBe("Deploy");
    expect(value(ownerTotpSource(CURRENT, CURRENT))).toBe("Stored");
    expect(value(ownerTotpSource(CURRENT, OLDER))).toBe("Deploy");
  });

  it("security: no deploy secret, or a malformed one, is no secret at all", () => {
    expect(value(ownerTotpSource(undefined, CURRENT))).toBe("Absent");
    expect(value(ownerTotpSource(CURRENT.toUpperCase(), CURRENT.toUpperCase()))).toBe("Absent");
  });
});
