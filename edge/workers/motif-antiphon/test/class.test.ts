// What Cadence's binding can reach on this Motif's class.
import { describe, expect, it } from "vitest";
import { AntiphonMotif } from "../src/index.ts";
import { publicNames } from "./helpers.ts";

describe("security: given the class Cadence binds", () => {
  it("answers manifest and call, and scheduled for the platform's Cron Trigger, and nothing else that would skip the checks", () => {
    expect(publicNames(AntiphonMotif)).toEqual(["call", "manifest", "scheduled"]);
  });
});
