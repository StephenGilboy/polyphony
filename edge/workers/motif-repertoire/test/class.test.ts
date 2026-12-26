// What Cadence's binding can reach on this Motif's class.
import { describe, expect, it } from "vitest";
import { RepertoireMotif } from "../src/index.ts";
import { publicNames } from "./helpers.ts";

describe("security: given the class Cadence binds", () => {
  it("answers manifest and call, and nothing else that would skip the checks", () => {
    expect(publicNames(RepertoireMotif)).toEqual(["call", "manifest"]);
  });
});
