// What is Repertoire's own in the configuration: the Library config and the
// Owner value (REP-0003). Pure domain functions. What every Motif shares is
// tested in @polyphony/motif.
import { describe, expect, it } from "vitest";
import { ownerValue, parseRepertoireConfig } from "../src/domain/config.ts";

describe("Repertoire's own configuration", () => {
  it("takes a non-empty Library config text and leaves the rest to the core", () => {
    expect(parseRepertoireConfig("{}")).toEqual({ ok: true, value: "{}" });
    for (const v of [undefined, "", null, 1]) expect(parseRepertoireConfig(v)).toEqual({ ok: false, problem: "missing-repertoire-config" });
  });

  it("security: passes the Owner value on unjudged, a missing one as empty, so the core refuses it and nothing is guessed (FU-789)", () => {
    expect(ownerValue("{{owner-subject-id}}")).toBe("{{owner-subject-id}}");
    expect(ownerValue(undefined)).toBe("");
    expect(ownerValue(42)).toBe("");
  });
});
