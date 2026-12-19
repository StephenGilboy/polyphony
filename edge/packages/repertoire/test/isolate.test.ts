// REP-0002 PR 5: Repertoire's WASM loads beside Counterpoint's in one workerd
// isolate, as motif-repertoire will load them, and a reset of one module
// leaves the other answering.
import { motifForBinding } from "@polyphony/counterpoint";
import { checkConfig } from "@polyphony/repertoire";
import { describe, expect, it } from "vitest";
import * as raw from "../wasm/repertoire_wasm.js";
import { CONFIG, LOCAL, envelope } from "./helpers";

describe("Counterpoint and Repertoire in one isolate", () => {
  it("both answer, and a reset of Repertoire's module leaves Counterpoint's answering", () => {
    expect(motifForBinding("MOTIF_REPERTOIRE")).toEqual({ ok: true, value: "repertoire" });
    expect(checkConfig(CONFIG, LOCAL)).toEqual(envelope("a synthetic config, locally"));
    raw.__wbg_reset_state();
    expect(motifForBinding("MOTIF_REPERTOIRE")).toEqual({ ok: true, value: "repertoire" });
    expect(checkConfig(CONFIG, LOCAL)).toEqual(envelope("a synthetic config, locally"));
  });
});
