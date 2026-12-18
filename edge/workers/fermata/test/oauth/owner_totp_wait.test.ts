// FER-0012 PR 2b, code review round 1 note 2: whether a confirm must wait
// for the authenticator's next code is a pure domain rule over
// Counterpoint's current step.
import { candidateSteps } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { mustWaitForNextStep } from "../../src/domain/owner_grant/code.ts";

const NOW = 1_797_000_015;
const current = (() => {
  const r = candidateSteps(NOW);
  if (!r.ok) throw new Error("steps");
  return r.value[1];
})();

describe("given the Owner's last used step, when a confirm arrives", () => {
  it("with none used yet, then it doesn't wait", () => expect(mustWaitForNextStep(null, NOW)).toBe(false));
  it("with the current step used, then it waits", () => expect(mustWaitForNextStep(current, NOW)).toBe(true));
  it("with the step before used, then it doesn't wait", () => expect(mustWaitForNextStep(current - 1, NOW)).toBe(false));
  it("with the step after used, then it waits", () => expect(mustWaitForNextStep(current + 1, NOW)).toBe(true));
  it("at a time Counterpoint refuses, then it answers null", () => expect(mustWaitForNextStep(null, -1)).toBeNull());
});
