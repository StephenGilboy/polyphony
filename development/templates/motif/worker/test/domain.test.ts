// The __Motif__ Motif's own domain: its manifest, its argument check and
// its Tools. TODO: replace the template's pins with the Motif's behaviour,
// one or more tests per acceptance line (D-32).
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/domain/args.ts";
import { __motif__Manifest } from "../src/domain/manifest.ts";
import { TODO_REPLY, runTool } from "../src/domain/tools.ts";

describe("manifest", () => {
  it("is a ToolManifest Counterpoint accepts, for motif __motif__", () => {
    const m = __motif__Manifest(CONTRACT_VERSION);
    expect(m.motif).toBe("__motif__");
    expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
  });
});

describe("the template's Tool", () => {
  it("answers with the fixed TODO line", () => {
    expect(runTool({ tool: "__motif__.todo" })).toEqual({ kind: "ok", content: [{ type: "text", text: TODO_REPLY }] });
  });

  it("takes no arguments", () => {
    expect(parseArgs("__motif__.todo", "{}").ok).toBe(true);
    expect(parseArgs("__motif__.todo", '{"x":1}').ok).toBe(false);
    expect(parseArgs("__motif__.other", "{}").ok).toBe(false);
  });
});
