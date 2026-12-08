// FUG-0002 Approach 1 (spike, kept as a test): Fugue's WASM loads beside
// Counterpoint's in one workerd isolate, as motif-fugue will load them, and
// a reset of one module leaves the other answering.
import { motifForBinding } from "@polyphony/counterpoint";
import { checkPost } from "@polyphony/fugue";
import { describe, expect, it } from "vitest";
import * as raw from "../wasm/fugue_wasm.js";
import { FIRST_POST } from "./fixtures/fugue";
import { value } from "./helpers";

describe("Counterpoint and Fugue in one isolate", () => {
  it("both answer, and a reset of Fugue's module leaves Counterpoint's answering", () => {
    expect(motifForBinding("MOTIF_FUGUE")).toEqual({ ok: true, value: "fugue" });
    expect(value(checkPost(FIRST_POST)).slug).toBe("first-post");
    raw.__wbg_reset_state();
    expect(motifForBinding("MOTIF_FUGUE")).toEqual({ ok: true, value: "fugue" });
    expect(value(checkPost(FIRST_POST)).slug).toBe("first-post");
  });
});
