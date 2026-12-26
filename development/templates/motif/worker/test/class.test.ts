// What Cadence's binding can reach on this Motif's class. Generic: the Motif
// template carries this file with only the Motif's names changed.
import { describe, expect, it } from "vitest";
import { __Motif__Motif } from "../src/index.ts";
import { publicNames } from "./helpers.ts";

describe("security: given the class Cadence binds", () => {
  it("answers manifest and call, and nothing else that would skip the checks", () => {
    expect(publicNames(__Motif__Motif)).toEqual(["call", "manifest"]);
  });
});
