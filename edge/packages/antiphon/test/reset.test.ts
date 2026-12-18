// ANT-0002 PR 4, the trap path against the real wasm-bindgen glue (built
// with --experimental-reset-state-function). Nothing in Rust panics, so no
// input is meant to trap; this is the bug path. A wrapped export throws
// RuntimeError("unreachable") once: that call gives Internal, the module's
// real reset runs, and the next call answers the shared fixture's envelope.
// Antiphon holds no handles, so there is nothing to rebuild after a reset.
import * as antiphon from "@polyphony/antiphon";
import { describe, expect, it } from "vitest";
import { Runtime } from "../src/runtime";
import * as raw from "../wasm/antiphon_wasm.js";
import { VOCABULARY, envelope } from "./helpers";

/** The raw module with its reset counted, and check_vocabulary trapping on its first call. */
function trapping() {
  let resets = 0;
  let calls = 0;
  const module = {
    limits: () => raw.limits(),
    oversized: (entry: string, argument: string) => raw.oversized(entry, argument),
    __wbg_reset_state: () => {
      resets += 1;
      raw.__wbg_reset_state();
    },
  };
  const checkVocabulary = (v: string): string => {
    calls += 1;
    if (calls === 1) throw new WebAssembly.RuntimeError("unreachable");
    return raw.check_vocabulary(v);
  };
  return { module, checkVocabulary, resets: () => resets };
}

describe("security: a WASM trap", () => {
  it("leaves the package's own reset-state function in the glue", () => {
    expect(typeof raw.__wbg_reset_state).toBe("function");
  });

  it("gives the trapping call Internal, runs the real reset once, and the next call answers the fixture's envelope", () => {
    const t = trapping();
    const rt = new Runtime(t.module);
    expect(rt.call(() => t.checkVocabulary(VOCABULARY))).toEqual({ ok: false, error: { type: "Internal" } });
    expect(t.resets()).toBe(1);
    expect(rt.call(() => t.checkVocabulary(VOCABULARY))).toEqual(envelope("check_vocabulary sample"));
    expect(t.resets()).toBe(1);
  });

  it("leaves the package answering after its module is reset, as it is on a trap", () => {
    raw.__wbg_reset_state();
    expect(antiphon.checkVocabulary(VOCABULARY)).toEqual(envelope("check_vocabulary sample"));
    expect(antiphon.limits()).toEqual(envelope("limits"));
  });

  it("gives Internal, never the thrown text, and never re-throws", () => {
    const rt = new Runtime(trapping().module);
    const r = rt.call(() => {
      throw new Error("input was: zq-marker-2207");
    });
    expect(r).toEqual({ ok: false, error: { type: "Internal" } });
    expect(JSON.stringify(r)).not.toContain("zq-marker");
  });
});
