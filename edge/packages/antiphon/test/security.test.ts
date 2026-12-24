// ANT-0002 PR 4: the boundary's security lines, in the Workers runtime (the
// WASM loading a deployed Worker has). Every argument is checked before it
// is copied into WASM; over its cap the answer is Rust's own and nothing of
// it is copied; malformed input never reaches Rust; errors never echo input;
// nothing is logged.
//
// "Copied in" is seen through the glue's TextEncoder: wasm-bindgen copies an
// ASCII prefix byte by byte and hands the rest of a string, from its first
// non-ASCII character on, to `encodeInto`. So every probe value here starts
// with a non-ASCII character, and a control shows the spy sees one that is
// copied.
import * as antiphon from "@polyphony/antiphon";
import type { Result } from "@polyphony/antiphon";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as raw from "../wasm/antiphon_wasm.js";
import { MESSAGE, NOTIFY, NOW, POLICY, REFERENCE, STORED, STORED_TRIAGE, TODAY, VERIFIED, VOCABULARY, errorOf, text, value, wire } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const L = antiphon.limits();

type Kind = "text" | "maybeText" | "wire" | "number" | "maybeNumber" | "flag";
type Entry = { names: string[]; kinds: Kind[]; good: string; call: (a: unknown[]) => Result<unknown> };

const t = (v: unknown) => v as string;
const n = (v: unknown) => v as number;
const w = <T>(v: unknown) => v as T;

/** Every export but limits and oversized: its arguments as exports.txt names them, a good case, and the package call. */
const ENTRIES: Record<string, Entry> = {
  check_vocabulary: { names: ["vocabulary"], kinds: ["text"], good: "check_vocabulary sample", call: (a) => antiphon.checkVocabulary(t(a[0])) },
  public_categories: { names: ["vocabulary"], kinds: ["text"], good: "public_categories sample", call: (a) => antiphon.publicCategories(t(a[0])) },
  intake: { names: ["vocabulary", "partial"], kinds: ["text", "text"], good: "intake category chosen", call: (a) => antiphon.intake(t(a[0]), t(a[1])) },
  accept_message: {
    names: ["vocabulary", "message", "sender"],
    kinds: ["text", "text", "wire"],
    good: "accept_message verified",
    call: (a) => antiphon.acceptMessage(t(a[0]), t(a[1]), w(a[2])),
  },
  acknowledgement: {
    names: ["vocabulary", "category", "reference"],
    kinds: ["text", "text", "text"],
    good: "acknowledgement",
    call: (a) => antiphon.acknowledgement(t(a[0]), t(a[1]), t(a[2])),
  },
  confirm_request: {
    names: ["vocabulary", "message", "sender", "nonce", "now", "lifetime"],
    kinds: ["text", "text", "wire", "text", "number", "number"],
    good: "confirm_request",
    call: (a) => antiphon.confirmRequest(t(a[0]), t(a[1]), w(a[2]), t(a[3]), n(a[4]), n(a[5])),
  },
  accept_confirmed: {
    names: ["vocabulary", "verified_claim", "message", "reply", "sender", "now", "nonce_used"],
    kinds: ["text", "text", "text", "text", "wire", "number", "flag"],
    good: "accept_confirmed",
    call: (a) => antiphon.acceptConfirmed(t(a[0]), t(a[1]), t(a[2]), t(a[3]), w(a[4]), n(a[5]), a[6] as boolean),
  },
  my_message: { names: ["stored", "caller"], kinds: ["text", "wire"], good: "my_message own", call: (a) => antiphon.myMessage(t(a[0]), w(a[1])) },
  retention_cutoffs: { names: ["today"], kinds: ["number"], good: "retention_cutoffs", call: (a) => antiphon.retentionCutoffs(n(a[0])) },
  deletion_day: {
    names: ["arrived", "handled", "is_handled", "spam"],
    kinds: ["number", "maybeNumber", "flag", "maybeNumber"],
    good: "deletion_day handled spam",
    call: (a) => antiphon.deletionDay(n(a[0]), a[1] as number | null, a[2] as boolean, a[3] as number | null),
  },
  triage_schema: { names: ["vocabulary"], kinds: ["text"], good: "triage_schema sample", call: (a) => antiphon.triageSchema(t(a[0])) },
  triage: {
    names: ["vocabulary", "stored", "model", "facts", "policy"],
    kinds: ["text", "text", "wire", "wire", "text"],
    good: "triage known sender high",
    call: (a) => antiphon.triage(t(a[0]), t(a[1]), w(a[2]), w(a[3]), t(a[4])),
  },
  flood_step: { names: ["state", "arrivals", "notify"], kinds: ["wire", "number", "text"], good: "flood_step turns on", call: (a) => antiphon.floodStep(w(a[0]), n(a[1]), t(a[2])) },
  notify: {
    names: ["vocabulary", "stored", "triage", "reference", "state", "notify", "now"],
    kinds: ["text", "text", "text", "text", "wire", "text", "number"],
    good: "notify high immediate",
    call: (a) => antiphon.notify(t(a[0]), t(a[1]), t(a[2]), t(a[3]), w(a[4]), t(a[5]), n(a[6])),
  },
  owner_email: {
    names: ["vocabulary", "stored", "triage", "reference"],
    kinds: ["text", "text", "text", "text"],
    good: "owner_email",
    call: (a) => antiphon.ownerEmail(t(a[0]), t(a[1]), t(a[2]), t(a[3])),
  },
  correct: {
    names: ["vocabulary", "stored", "previous", "change"],
    kinds: ["text", "text", "maybeText", "text"],
    good: "correct again",
    call: (a) => antiphon.correct(t(a[0]), t(a[1]), a[2] as string | null, t(a[3])),
  },
  in_effect: {
    names: ["stored", "triage", "correction"],
    kinds: ["text", "maybeText", "maybeText"],
    good: "in_effect corrected",
    call: (a) => antiphon.inEffect(t(a[0]), a[1] as string | null, a[2] as string | null),
  },
  inbox_entry: {
    names: ["stored", "triage", "correction"],
    kinds: ["text", "maybeText", "maybeText"],
    good: "inbox_entry corrected",
    call: (a) => antiphon.inboxEntry(t(a[0]), a[1] as string | null, a[2] as string | null),
  },
  owner_view: {
    names: ["vocabulary", "stored", "triage", "correction"],
    kinds: ["text", "text", "maybeText", "maybeText"],
    good: "owner_view triaged and corrected",
    call: (a) => antiphon.ownerView(t(a[0]), t(a[1]), a[2] as string | null, a[3] as string | null),
  },
  public_changes: {
    names: ["previous", "vocabulary"],
    kinds: ["maybeText", "text"],
    good: "public_changes reworded",
    call: (a) => antiphon.publicChanges(a[0] as string | null, t(a[1])),
  },
  standing: { names: ["mark", "handled"], kinds: ["text", "flag"], good: "standing recognised", call: (a) => antiphon.standing(w(a[0]), a[1] as boolean) },
  marked_sender: { names: ["stored"], kinds: ["text"], good: "marked_sender verified", call: (a) => antiphon.markedSender(t(a[0])) },
  check_policy_config: { names: ["policy"], kinds: ["text"], good: "check_policy_config", call: (a) => antiphon.checkPolicyConfig(t(a[0])) },
  check_notify_config: { names: ["notify"], kinds: ["text"], good: "check_notify_config", call: (a) => antiphon.checkNotifyConfig(t(a[0])) },
};

/** The good case's arguments as the package takes them (wires parsed). */
function goodArgs(e: Entry): unknown[] {
  return e.kinds.map((k, i) => (k === "wire" ? wire(e.good, i) : k === "text" ? text(e.good, i) : (JSON.parse(JSON.stringify(text(e.good, i) ?? null)) as unknown)));
}

/** Every string the glue's TextEncoder is handed while `f` runs. */
function encoded(f: () => void): string[] {
  const seen: string[] = [];
  const into = TextEncoder.prototype.encodeInto;
  const enc = TextEncoder.prototype.encode;
  vi.spyOn(TextEncoder.prototype, "encodeInto").mockImplementation(function (this: TextEncoder, s: string, view: Uint8Array) {
    seen.push(s);
    return into.call(this, s, view);
  });
  vi.spyOn(TextEncoder.prototype, "encode").mockImplementation(function (this: TextEncoder, s?: string) {
    seen.push(s ?? "");
    return enc.call(this, s);
  });
  f();
  vi.restoreAllMocks();
  return seen;
}

/** Rust's own answer for `entry`'s `argument` over its cap. */
const rustOversized = (entry: string, argument: string): unknown => (JSON.parse(raw.oversized(entry, argument)) as { error: unknown }).error;

/** A value whose copy the spy would see, `bytes` UTF-8 bytes long (a non-ASCII first character). */
const probe = (bytes: number): string => `é${"x".repeat(bytes - 2)}`;

// -------------------------------------------------------------------- caps

describe("security: every capped argument is checked before it is copied into WASM", () => {
  it("has a cap for every text and wire argument the package copies in, and no other", () => {
    for (const [entry, e] of Object.entries(ENTRIES)) {
      const capped = e.names.filter((_, i) => e.kinds[i] === "text" || e.kinds[i] === "maybeText" || e.kinds[i] === "wire").sort();
      expect(Object.keys(L.bytes[entry] ?? {}).sort(), entry).toEqual(capped);
    }
  });

  it("sees a copy: an argument at its cap reaches the glue's encoder (the control)", () => {
    const at = probe(L.bytes.check_vocabulary?.vocabulary ?? 0);
    expect(encoded(() => antiphon.checkVocabulary(at))).toContain(at);
  });

  it("answers one byte over any cap with Rust's own value, and copies nothing of it in", () => {
    let checked = 0;
    for (const [entry, e] of Object.entries(ENTRIES)) {
      e.kinds.forEach((kind, i) => {
        if (kind !== "text" && kind !== "maybeText" && kind !== "wire") return;
        const argument = e.names[i] ?? "";
        const cap = L.bytes[entry]?.[argument] ?? 0;
        const args = goodArgs(e);
        // A wire is measured as the JSON text the package builds from it.
        const over = kind === "wire" ? { pad: probe(cap) } : probe(cap + 1);
        args[i] = over;
        let r: Result<unknown> | undefined;
        const seen = encoded(() => {
          r = e.call(args);
        });
        expect(r && errorOf(r), `${entry}.${argument}`).toEqual(rustOversized(entry, argument));
        // Only oversized's own two names were copied in.
        expect(seen.every((s) => s === entry || s === argument), `${entry}.${argument}`).toBe(true);
        checked += 1;
      });
    }
    // Every cap but oversized's own (its two names are the package's, never a caller's).
    expect(checked).toBe(Object.entries(L.bytes).reduce((m, [entry, caps]) => m + (entry === "oversized" ? 0 : Object.keys(caps).length), 0));
  });

  it("counts a 4-byte character that crosses a cap as over it, and one that ends at the cap as within it", () => {
    const cap = L.bytes.accept_message?.message ?? 0;
    const crossing = `é${"x".repeat(cap - 5)}😀`; // 2 + (cap - 5) + 4 = cap + 1 bytes
    const ending = `é${"x".repeat(cap - 6)}😀`; // exactly cap bytes
    const over = encoded(() => expect(errorOf(antiphon.acceptMessage(VOCABULARY, crossing, VERIFIED))).toEqual(rustOversized("accept_message", "message")));
    expect(over.some((s) => s.includes("😀"))).toBe(false);
    const within = encoded(() => expect(errorOf(antiphon.acceptMessage(VOCABULARY, ending, VERIFIED)).type).toBe("Refused"));
    expect(within.some((s) => s.includes("😀"))).toBe(true);
  });

  it("never copies a model output over its cap into the raw triage export", () => {
    const marker = "é-zq-marker-7731";
    const cap = L.model_output;
    for (const output of [marker + "x".repeat(cap), `${marker}${"x".repeat(cap - marker.length - 3)}😀`]) {
      let r: Result<antiphon.TriageAnswer> | undefined;
      const seen = encoded(() => {
        r = antiphon.triage(VOCABULARY, STORED, { output }, { standing: "known", today: TODAY }, POLICY);
      });
      expect(value(r as Result<antiphon.TriageAnswer>).triage).toEqual({ state: "untriaged", why: "schema_miss", problems: [] });
      expect(seen.some((s) => s.includes("zq-marker"))).toBe(false);
    }
    // The control: an output at its cap is copied in, and the spy sees it.
    const at = marker + "x".repeat(cap - marker.length - 1);
    const seen = encoded(() => value(antiphon.triage(VOCABULARY, STORED, { output: at }, { standing: "known", today: TODAY }, POLICY)));
    expect(seen.some((s) => s.includes("zq-marker"))).toBe(true);
  });
});

// ------------------------------------------------------- malformed input

describe("security: input that can't reach Rust unchanged is refused before any copy", () => {
  it("refuses a lone surrogate in a text argument or in a wire's field: MalformedInput", () => {
    for (const bad of ["é\uD800", "\uDFFFé"]) {
      const seen = encoded(() => {
        expect(errorOf(antiphon.acceptMessage(VOCABULARY, bad, VERIFIED))).toEqual({ type: "MalformedInput" });
        expect(errorOf(antiphon.acceptMessage(VOCABULARY, MESSAGE, { verified: bad } as never))).toEqual({ type: "MalformedInput" });
        expect(errorOf(antiphon.checkVocabulary(bad))).toEqual({ type: "MalformedInput" });
      });
      expect(seen).toEqual([]);
    }
  });

  it("gives a model wire with any key beside the output InvalidWire, over the output's cap or under it, and never copies an over-cap output in", () => {
    for (const output of ["{}", `é-zq-marker${"x".repeat(L.model_output)}`]) {
      let r: Result<antiphon.TriageAnswer> | undefined;
      const seen = encoded(() => {
        r = antiphon.triage(VOCABULARY, STORED, { output, not_run: true } as never, { standing: "known", today: TODAY }, POLICY);
      });
      expect(r && errorOf(r)).toEqual({ type: "InvalidWire", detail: { argument: "model" } });
      expect(seen.some((s) => s.includes("zq-marker"))).toBe(false);
    }
  });

  it("makes a lone surrogate in a model output U+FFFD and triages it, rather than leaving the Message without a Triage", () => {
    const r = antiphon.triage(VOCABULARY, STORED, { output: "\uD800" }, { standing: "known", today: TODAY }, POLICY);
    expect(value(r).triage).toMatchObject({ state: "untriaged", why: "schema_miss" });
  });

  it("refuses every wrong JS type in every argument kind, and the isolate keeps serving", () => {
    const wrong: Record<Kind, unknown[]> = {
      text: [undefined, null, 1, {}, ["x"], true],
      maybeText: [undefined, 1, {}, ["x"], true],
      wire: [undefined, null, "{}", 1, true],
      number: [undefined, null, "1", true, 1n],
      maybeNumber: [undefined, "1", true],
      flag: [undefined, null, 0, "true"],
    };
    let checked = 0;
    for (const [entry, e] of Object.entries(ENTRIES)) {
      e.kinds.forEach((kind, i) => {
        for (const bad of wrong[kind]) {
          const args = goodArgs(e);
          args[i] = bad;
          const seen = encoded(() => expect(errorOf(e.call(args)), `${entry}.${e.names[i]} = ${String(bad)}`).toEqual({ type: "MalformedInput" }));
          expect(seen).toEqual([]);
          checked += 1;
        }
      });
    }
    expect(checked).toBeGreaterThan(100);
    expect(value(antiphon.checkPolicyConfig(POLICY))).toEqual({ first_time_cap: "normal" });
  });

  it("refuses a wire that JSON.stringify can't write (a cycle, a BigInt): MalformedInput", () => {
    const cycle: Record<string, unknown> = { verified: VERIFIED.verified };
    cycle.self = cycle;
    expect(errorOf(antiphon.acceptMessage(VOCABULARY, MESSAGE, cycle as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(antiphon.acceptMessage(VOCABULARY, MESSAGE, { verified: 1n } as never))).toEqual({ type: "MalformedInput" });
  });
});

// -------------------------------------------------------------- no echo

describe("security: errors never echo what they were given (D-99)", () => {
  const marker = "zq-marker-5519";

  it("gives errors that hold none of a marked input", () => {
    const stored = STORED.replace('"confirmation":"unconfirmed"', `"confirmation":"${marker}"`);
    const answers = [
      antiphon.acceptMessage(VOCABULARY, MESSAGE, { verified: marker } as never),
      antiphon.acceptMessage(VOCABULARY, MESSAGE, { ...VERIFIED, [marker]: 1 } as never),
      antiphon.myMessage(stored, VERIFIED),
      antiphon.myMessage(STORED, { verified: `${"b".repeat(42)}w` }),
      antiphon.notify(VOCABULARY, STORED, STORED_TRIAGE.replace("known_sender", marker), REFERENCE, wire("notify high immediate", 4), NOTIFY, NOW),
      antiphon.ownerEmail(VOCABULARY, STORED, STORED_TRIAGE, marker),
      antiphon.triage(VOCABULARY, STORED, { output: "{}", [marker]: 1 } as never, { standing: "known", today: TODAY }, POLICY),
      antiphon.triage(VOCABULARY, STORED, { output: `{"priority":"${marker}"}` }, { standing: "known", today: TODAY }, POLICY),
      antiphon.triage(VOCABULARY, STORED, { not_run: true }, { standing: marker, today: TODAY } as never, POLICY),
      antiphon.confirmRequest(VOCABULARY, MESSAGE, VERIFIED, marker, NOW, 30),
      antiphon.checkVocabulary(`é${marker}`.repeat(L.bytes.check_vocabulary?.vocabulary ?? 0)),
    ];
    for (const r of answers) expect(JSON.stringify(r)).not.toContain(marker);
    expect(answers.filter((r) => !r.ok).length).toBe(answers.length - 1); // triage of an off-schema output is Untriaged, not an error
  });

  it("never logs what it is given, whatever it answers", () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m));
    for (const e of Object.values(ENTRIES)) {
      e.call(goodArgs(e));
      e.call(goodArgs(e).map((a) => (typeof a === "string" ? `{${marker}` : a)));
      e.call(goodArgs(e).map(() => undefined));
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
