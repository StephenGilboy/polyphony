// FER-0001: Fermata's configuration, read by the pure domain
// (src/domain/config.ts). Every problem is named by its setting, never by
// its value; the rules themselves are Counterpoint's.
import { describe, expect, it } from "vitest";
import { readConfig } from "../src/domain/config.ts";
import { LIFETIMES, fermataBindings } from "./fixtures/config.ts";

const good = { POLYPHONY_ENVIRONMENT: "staging", ...fermataBindings("staging") };

function problems(over: Record<string, unknown>): string[] {
  const r = readConfig({ ...good, ...over });
  return r.ok ? [] : [...r.problems];
}

describe("Fermata's config, read in the domain", () => {
  it("reads a complete config", () => {
    const r = readConfig(good);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.environment).toBe("staging");
      expect(r.value.lifetimes).toEqual(LIFETIMES);
    }
  });

  it.each([
    [{ POLYPHONY_ENVIRONMENT: "dev" }, ["POLYPHONY_ENVIRONMENT"]],
    [{ POLYPHONY_ENVIRONMENT: undefined }, ["POLYPHONY_ENVIRONMENT"]],
    [{ SUBJECT_PEPPER: undefined }, ["SUBJECT_PEPPER"]],
    [{ SUBJECT_PEPPER: "" }, ["SUBJECT_PEPPER"]],
    [{ OWNER_EMAIL: undefined }, ["OWNER_EMAIL"]],
    [{ OWNER_EMAIL: 7 }, ["OWNER_EMAIL"]],
    [{ OWNER_SUBJECT_ID: undefined }, ["OWNER_SUBJECT_ID"]],
    [{ OWNER_SUBJECT_ID: "chat" }, ["OWNER_SUBJECT_ID"]],
    [{ OWNER_SUBJECT_ID: "" }, ["OWNER_SUBJECT_ID"]],
    [{ FERMATA_LIFETIMES: undefined }, ["FERMATA_LIFETIMES"]],
    [{ FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, access_token: 3601 }) }, ["FERMATA_LIFETIMES.access_token:AboveCeiling"]],
    [{ FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, grant_owner: undefined }) }, ["FERMATA_LIFETIMES.grant_owner:Missing"]],
    [{ SUBJECT_PEPPER: undefined, OWNER_EMAIL: undefined }, ["SUBJECT_PEPPER", "OWNER_EMAIL"]],
  ] as const)("refuses %o naming %o", (over, names) => {
    expect(problems(over)).toEqual(names);
  });
});
