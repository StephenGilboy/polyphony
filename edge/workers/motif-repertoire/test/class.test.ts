// What a binding can reach on this Worker's two classes.
import { describe, expect, it } from "vitest";
import { Backup, RepertoireMotif } from "../src/index.ts";
import { publicNames } from "./helpers.ts";

describe("security: given the class Cadence binds", () => {
  it("answers manifest and call, and nothing else that would skip the checks", () => {
    expect(publicNames(RepertoireMotif)).toEqual(["call", "manifest"]);
  });
});

describe("security: given the class the backup Worker binds (OPS-0005)", () => {
  it("is there, and answers describe and copy and nothing else", () => {
    expect(publicNames(Backup)).toEqual(["copy", "describe"]);
  });
});
