// FUG-0002 security (a WASM trap) against the real wasm-bindgen glue, built
// with --experimental-reset-state-function: after the module is reset, as
// the package does on a trap, each handle kind made before it behaves as
// stated. FugueConfig, PostIndex and FugueKeys are rebuilt from their
// TS-held text; an unused gate or query handle still works (it holds only
// text and other handles); a gate or query handle whose call trapped gives
// MalformedInput afterwards. Never a stale state.
import { type Result, acceptPost, acceptResponse, checkNote, latestPage, latestQuery, moderate, moderationGate } from "@polyphony/fugue";
import { describe, expect, it } from "vitest";
import * as raw from "../wasm/fugue_wasm.js";
import { CHAT_SENDER, CONSTRUCTIVE, FIRST_POST, NOTE_TEXT, NOW, OPEN_FACTS, SAFE, VERIFIED_KEY, noteEntry, responseText } from "./fixtures/fugue";
import { errorOf, noteRows, value, world } from "./helpers";

let internals = 0;

/** The answer, or Internal: what a call through a pre-reset handle may give. */
function answersOrInternal<T>(r: Result<T>, check: (v: T) => void): void {
  if (!r.ok && r.error.type === "Internal") internals += 1;
  else check(value(r));
}

describe("security: a reset of the real WASM module", () => {
  it("leaves the package's own reset-state function in the glue", () => {
    expect(typeof raw.__wbg_reset_state).toBe("function");
  });

  it("gives a call through a pre-reset handle its answer or Internal, then every handle kind answers", async () => {
    const w = await world();
    const gate = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate;
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));

    raw.__wbg_reset_state();
    answersOrInternal(acceptPost(w.index, "first-post", FIRST_POST), (p) => expect(p.slug).toBe("first-post"));

    // Config, index and keys made before the reset answer correctly.
    expect(value(checkNote(NOTE_TEXT, w.config)).published).toBe("2027-01-03T08:00:00Z");
    expect(value(acceptPost(w.index, "first-post", FIRST_POST)).slug).toBe("first-post");
    const accepted = value(acceptResponse(w.index, "first-post", FIRST_POST, responseText("Hi."), CHAT_SENDER, "chat_send_card", w.keys, w.config));
    expect(accepted.sender_key.startsWith("v1:chat:")).toBe(true);
    // Gate and query handles not yet used still work.
    expect(value(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE)).disposition).toBe("collected");
    expect(value(latestPage(q.query, [noteEntry(1)], w.index, [], await noteRows(1))).body.items).toHaveLength(1);
  });

  it("gives MalformedInput, never a stale answer, for a gate or query handle whose call trapped", async () => {
    const w = await world();
    const gate = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate;
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    // Each reset makes the next raw call through a pre-reset handle trap (the
    // glue refuses it), so the call that spends the handle may be the one
    // that trapped. Either way the handle is spent before the call.
    raw.__wbg_reset_state();
    answersOrInternal(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE), (d) => expect(d.disposition).toBe("collected"));
    expect(errorOf(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE))).toEqual({ type: "MalformedInput" });
    raw.__wbg_reset_state();
    answersOrInternal(latestPage(q.query, [noteEntry(1)], w.index, [], await noteRows(1)), (p) => expect(p.body.items).toHaveLength(1));
    expect(errorOf(latestPage(q.query, [noteEntry(1)], w.index, [], await noteRows(1)))).toEqual({ type: "MalformedInput" });
  });

  it("reset the package's own module instance: the glue refused a stale handle at least once", () => {
    // wasm-bindgen 0.2.130's glue throws on a handle from before a reset;
    // seeing Internal shows this file's import is the module the package
    // uses, so the tests above exercised the package's recovery.
    expect(internals).toBeGreaterThan(0);
  });
});
