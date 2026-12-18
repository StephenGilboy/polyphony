// ANT-0002 PR 4: Antiphon's WASM loads beside Counterpoint's in one workerd
// isolate, as motif-antiphon will load them, and a reset of one module
// leaves the other answering.
import { checkVocabulary } from "@polyphony/antiphon";
import { motifForBinding } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import * as raw from "../wasm/antiphon_wasm.js";
import { VOCABULARY, envelope } from "./helpers";

describe("Counterpoint and Antiphon in one isolate", () => {
  it("both answer, and a reset of Antiphon's module leaves Counterpoint's answering", () => {
    expect(motifForBinding("MOTIF_ANTIPHON")).toEqual({ ok: true, value: "antiphon" });
    expect(checkVocabulary(VOCABULARY)).toEqual(envelope("check_vocabulary sample"));
    raw.__wbg_reset_state();
    expect(motifForBinding("MOTIF_ANTIPHON")).toEqual({ ok: true, value: "antiphon" });
    expect(checkVocabulary(VOCABULARY)).toEqual(envelope("check_vocabulary sample"));
  });
});
