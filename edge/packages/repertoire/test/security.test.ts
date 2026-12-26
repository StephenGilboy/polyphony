// REP-0002 PR 5: the boundary's security lines, in the Workers runtime (the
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
import * as repertoire from "@polyphony/repertoire";
import type { Result } from "@polyphony/repertoire";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as raw from "../wasm/repertoire_wasm.js";
import { CHAT, CONFIG, CONTEXT, HASH, IN_USE, LABELS, LOCAL, PROPOSAL, RECORDS, SKETCHES, STORED_PROPOSAL, STORED_RECORD, TODAY, errorOf, text, value, wire } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const L = repertoire.limits();

type Kind = "text" | "wire";
type Entry = { names: string[]; kinds: Kind[]; good: string; call: (a: unknown[]) => Result<unknown> };

const t = (v: unknown) => v as string;
const e = (v: unknown) => v as repertoire.EnvironmentWire;
const w = <T>(v: unknown) => v as T;

/** Every export but limits and oversized: its arguments as exports.txt names them, a good case, and the package call. */
const ENTRIES: Record<string, Entry> = {
  check_config: { names: ["config", "environment"], kinds: ["text", "text"], good: "a synthetic config, locally", call: (a) => repertoire.checkConfig(t(a[0]), e(a[1])) },
  themes: { names: ["config", "used", "environment"], kinds: ["text", "wire", "text"], good: "the Theme vocabulary", call: (a) => repertoire.themes(t(a[0]), w(a[1]), e(a[2])) },
  lessons: {
    names: ["viewer", "ids", "records", "today", "environment"],
    kinds: ["wire", "wire", "wire", "text", "text"],
    good: "lessons for the chat",
    call: (a) => repertoire.lessons(w(a[0]), w(a[1]), w(a[2]), t(a[3]), e(a[4])),
  },
  lookup: {
    names: ["viewer", "id", "records", "environment"],
    kinds: ["wire", "text", "wire", "text"],
    good: "a public lesson looked up by the chat",
    call: (a) => repertoire.lookup(w(a[0]), t(a[1]), w(a[2]), e(a[3])),
  },
  search_words: { names: ["words"], kinds: ["text"], good: "search words with FTS syntax", call: (a) => repertoire.searchWords(t(a[0])) },
  index_row: { names: ["record", "environment"], kinds: ["text", "text"], good: "the index row of a public lesson", call: (a) => repertoire.indexRow(t(a[0]), e(a[1])) },
  search_scope: { names: ["caller"], kinds: ["wire"], good: "the chat's search scope", call: (a) => repertoire.searchScope(w(a[0])) },
  framed_lessons: {
    names: ["config", "caller", "ids", "records", "today", "environment"],
    kinds: ["text", "wire", "wire", "wire", "text", "text"],
    good: "framed lessons for the chat",
    call: (a) => repertoire.framedLessons(t(a[0]), w(a[1]), w(a[2]), w(a[3]), t(a[4]), e(a[5])),
  },
  framed_lookup: {
    names: ["config", "caller", "id", "records", "today", "environment"],
    kinds: ["text", "wire", "text", "wire", "text", "text"],
    good: "a public lesson framed for the chat",
    call: (a) => repertoire.framedLookup(t(a[0]), w(a[1]), t(a[2]), w(a[3]), t(a[4]), e(a[5])),
  },
  add_sketch: {
    names: ["config", "draft", "context"],
    kinds: ["text", "text", "wire"],
    good: "a sketch added locally",
    call: (a) => repertoire.addSketch(t(a[0]), t(a[1]), w(a[2])),
  },
  sketches: { names: ["sketches", "environment"], kinds: ["wire", "text"], good: "two sketches", call: (a) => repertoire.sketches(w(a[0]), e(a[1])) },
  sketch_expired: {
    names: ["last_read", "today"],
    kinds: ["text", "text"],
    good: "a sketch read 181 days ago",
    call: (a) => repertoire.sketchExpired(t(a[0]), t(a[1])),
  },
  propose: {
    names: ["config", "proposal", "records", "used", "context"],
    kinds: ["text", "text", "wire", "wire", "wire"],
    good: "a proposal",
    call: (a) => repertoire.propose(t(a[0]), t(a[1]), w(a[2]), w(a[3]), w(a[4])),
  },
  my_proposal: {
    names: ["config", "stored", "used", "environment"],
    kinds: ["text", "text", "wire", "text"],
    good: "my proposal",
    call: (a) => repertoire.myProposal(t(a[0]), t(a[1]), w(a[2]), e(a[3])),
  },
  close_to_agents: {
    names: ["proposals", "agents", "environment"],
    kinds: ["wire", "wire", "text"],
    good: "an import close to an agent's proposal",
    call: (a) => repertoire.closeToAgents(w(a[0]), w(a[1]), e(a[2])),
  },
  proposal_summary: {
    names: ["config", "stored", "records", "duplicates", "used", "beside", "environment"],
    kinds: ["text", "text", "wire", "wire", "wire", "wire", "text"],
    good: "a proposal summary",
    call: (a) => repertoire.proposalSummary(t(a[0]), t(a[1]), w(a[2]), w(a[3]), w(a[4]), w(a[5]), e(a[6])),
  },
  duplicate_words: {
    names: ["stored", "environment"],
    kinds: ["text", "text"],
    good: "the duplicate words of a proposal",
    call: (a) => repertoire.duplicateWords(t(a[0]), e(a[1])),
  },
  framed_proposal: {
    names: ["config", "stored", "records", "used", "environment"],
    kinds: ["text", "text", "wire", "wire", "text"],
    good: "a proposal framed for a model",
    call: (a) => repertoire.framedProposal(t(a[0]), t(a[1]), w(a[2]), w(a[3]), e(a[4])),
  },
  decline: {
    names: ["stored", "reason", "environment"],
    kinds: ["text", "text", "text"],
    good: "a proposal declined as wrong",
    call: (a) => repertoire.decline(t(a[0]), w(a[1]), e(a[2])),
  },
  approval_form: {
    names: ["config", "proposals", "records", "used", "public", "origin", "environment"],
    kinds: ["text", "wire", "wire", "wire", "wire", "wire", "text"],
    good: "an approval form for one proposal",
    call: (a) => repertoire.approvalForm(t(a[0]), w(a[1]), w(a[2]), w(a[3]), w(a[4]), w(a[5]), e(a[6])),
  },
  audience_change: {
    names: ["config", "record", "audience", "public", "environment"],
    kinds: ["text", "text", "text", "wire", "text"],
    good: "a public lesson narrowed to the owner",
    call: (a) => repertoire.audienceChange(t(a[0]), t(a[1]), t(a[2]), w(a[3]), e(a[4])),
  },
  rewiden: {
    names: ["config", "record", "audience", "confirmed", "public", "environment"],
    kinds: ["text", "text", "text", "wire", "wire", "text"],
    good: "an owner lesson rewidened with the hash the owner saw",
    call: (a) => repertoire.rewiden(t(a[0]), t(a[1]), t(a[2]), w(a[3]), w(a[4]), e(a[5])),
  },
  proposal_view: { names: ["stored", "environment"], kinds: ["text", "text"], good: "a proposal view", call: (a) => repertoire.proposalView(t(a[0]), e(a[1])) },
  approval: {
    names: ["config", "stored", "audience", "records", "labels", "environment"],
    kinds: ["text", "text", "text", "wire", "wire", "text"],
    good: "an approval to the public",
    call: (a) => repertoire.approval(t(a[0]), t(a[1]), t(a[2]), w(a[3]), w(a[4]), e(a[5])),
  },
  publish: {
    names: ["config", "stored", "audience", "confirmed", "records", "labels", "context"],
    kinds: ["text", "text", "text", "wire", "wire", "wire", "wire"],
    good: "a publish with the hash the owner saw",
    call: (a) => repertoire.publish(t(a[0]), t(a[1]), t(a[2]), w(a[3]), w(a[4]), w(a[5]), w(a[6])),
  },
  withdraw: {
    names: ["stored_record", "reason", "today", "environment"],
    kinds: ["text", "text", "text", "text"],
    good: "a withdrawal for privacy",
    call: (a) => repertoire.withdraw(t(a[0]), w(a[1]), t(a[2]), e(a[3])),
  },
};

/** The good case's arguments as the package takes them (wires parsed, the tick a boolean). */
function goodArgs(entry: Entry): unknown[] {
  return entry.kinds.map((k, i) => (k === "wire" ? wire(entry.good, i) : text(entry.good, i)));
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

describe("security: every argument is checked before it is copied into WASM", () => {
  it("covers every export but limits and oversized", () => {
    expect(Object.keys(ENTRIES).sort()).toEqual(Object.keys(L.bytes).filter((k) => k !== "oversized").sort());
  });

  it("has a cap for every argument the package copies in, and no other", () => {
    for (const [entry, x] of Object.entries(ENTRIES)) {
      expect(Object.keys(L.bytes[entry] ?? {}).sort(), entry).toEqual([...x.names].sort());
    }
  });

  it("answers every good case, so each over-cap probe below differs from it in one argument", () => {
    for (const [entry, x] of Object.entries(ENTRIES)) expect(x.call(goodArgs(x)).ok, entry).toBe(true);
  });

  it("sees a copy: an argument at its cap reaches the glue's encoder (the control)", () => {
    const at = probe(L.bytes.check_config?.config ?? 0);
    expect(encoded(() => repertoire.checkConfig(at, LOCAL))).toContain(at);
  });

  it("answers one byte over any text or wire cap with Rust's own value, and copies nothing of it in", () => {
    let checked = 0;
    for (const [entry, x] of Object.entries(ENTRIES)) {
      x.kinds.forEach((kind, i) => {
        const argument = x.names[i] ?? "";
        const cap = L.bytes[entry]?.[argument] ?? 0;
        const args = goodArgs(x);
        // A wire is measured as the JSON text the package builds from it.
        args[i] = kind === "text" ? probe(cap + 1) : { pad: probe(cap) };
        let r: Result<unknown> | undefined;
        const seen = encoded(() => {
          r = x.call(args);
        });
        expect(r && errorOf(r), `${entry}.${argument}`).toEqual(rustOversized(entry, argument));
        // Only oversized's own two names were copied in.
        expect(
          seen.every((s) => s === entry || s === argument),
          `${entry}.${argument}`,
        ).toBe(true);
        checked += 1;
      });
    }
    // Every cap but oversized's own.
    const caps = Object.entries(L.bytes).reduce((m, [entry, c]) => m + (entry === "oversized" ? 0 : Object.keys(c).length), 0);
    expect(checked).toBe(caps);
  });

  it("counts a 4-byte character that crosses a cap as over it, and one that ends at the cap as within it", () => {
    const cap = L.bytes.propose?.proposal ?? 0;
    const crossing = `é${"x".repeat(cap - 5)}😀`; // 2 + (cap - 5) + 4 = cap + 1 bytes
    const ending = `é${"x".repeat(cap - 6)}😀`; // exactly cap bytes
    const over = encoded(() => expect(errorOf(repertoire.propose(CONFIG, crossing, [], IN_USE, CONTEXT))).toEqual(rustOversized("propose", "proposal")));
    expect(over.some((s) => s.includes("😀"))).toBe(false);
    const within = encoded(() => expect(errorOf(repertoire.propose(CONFIG, ending, [], IN_USE, CONTEXT)).type).toBe("Refused"));
    expect(within.some((s) => s.includes("😀"))).toBe(true);
  });
});

// ------------------------------------------------------- malformed input

describe("security: input that can't reach Rust unchanged is refused before any copy", () => {
  it("refuses a lone surrogate in a text argument or in a wire's field: MalformedInput", () => {
    for (const bad of ["é\uD800", "\uDFFFé"]) {
      const seen = encoded(() => {
        expect(errorOf(repertoire.propose(CONFIG, bad, [], IN_USE, CONTEXT))).toEqual({ type: "MalformedInput" });
        expect(errorOf(repertoire.propose(CONFIG, PROPOSAL, [], IN_USE, { ...CONTEXT, client_name: bad }))).toEqual({ type: "MalformedInput" });
        expect(errorOf(repertoire.lessons({ visitor: { groups: [bad] } }, [], [], TODAY, LOCAL))).toEqual({ type: "MalformedInput" });
        expect(errorOf(repertoire.sketches([bad], LOCAL))).toEqual({ type: "MalformedInput" });
        expect(errorOf(repertoire.checkConfig(bad, LOCAL))).toEqual({ type: "MalformedInput" });
      });
      expect(seen).toEqual([]);
    }
  });

  it("refuses every wrong JS type in every argument kind, and the isolate keeps serving", () => {
    const wrong: Record<Kind, unknown[]> = {
      text: [undefined, null, 1, {}, ["x"], true],
      wire: [undefined, null, "{}", 1, true],
    };
    let checked = 0;
    for (const [entry, x] of Object.entries(ENTRIES)) {
      x.kinds.forEach((kind, i) => {
        for (const bad of wrong[kind]) {
          const args = goodArgs(x);
          args[i] = bad;
          const seen = encoded(() => expect(errorOf(x.call(args)), `${entry}.${x.names[i]} = ${String(bad)}`).toEqual({ type: "MalformedInput" }));
          expect(seen).toEqual([]);
          checked += 1;
        }
      });
    }
    expect(checked).toBeGreaterThan(200);
    expect(value(repertoire.themes(CONFIG, [], LOCAL))).toEqual(["ci", "merging", "security-checks", "testing"]);
  });

  it("refuses a wire that JSON.stringify can't write (a cycle, a BigInt): MalformedInput", () => {
    const cycle: Record<string, unknown> = { ...CONTEXT };
    cycle.self = cycle;
    expect(errorOf(repertoire.propose(CONFIG, PROPOSAL, [], IN_USE, cycle as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(repertoire.propose(CONFIG, PROPOSAL, [], IN_USE, { ...CONTEXT, random: 1n } as never))).toEqual({ type: "MalformedInput" });
  });
});

// -------------------------------------------------------------- no echo

describe("security: errors never echo what they were given", () => {
  const marker = "zq-marker-5519";

  it("gives errors that hold none of a marked input", () => {
    const answers = [
      repertoire.checkConfig(`{"${marker}":1}`, LOCAL),
      repertoire.checkConfig(CONFIG, marker as never),
      repertoire.checkConfig(`é${marker}`.repeat(L.bytes.check_config?.config ?? 0), LOCAL),
      repertoire.propose(CONFIG, PROPOSAL.replace("{", `{"${marker}":1,`), [], IN_USE, CONTEXT),
      repertoire.propose(CONFIG, PROPOSAL.replace("Baseline first", `Baseline first ${marker}\u0007`), [], IN_USE, CONTEXT),
      repertoire.propose(CONFIG, PROPOSAL, [], IN_USE, { ...CONTEXT, [marker]: 1 } as never),
      repertoire.propose(CONFIG, PROPOSAL, [`{"${marker}":1}`], IN_USE, CONTEXT),
      repertoire.addSketch(CONFIG, `{"${marker}":1}`, CONTEXT),
      repertoire.addSketch(CONFIG, text("a sketch added locally", 1), { ...CONTEXT, random: marker }),
      repertoire.lessons({ visitor: { groups: [marker] } }, [], RECORDS, TODAY, LOCAL),
      repertoire.lessons(CHAT, [marker], RECORDS, TODAY, LOCAL),
      repertoire.lessons(CHAT, [], RECORDS, marker, LOCAL),
      repertoire.lookup(CHAT, marker, RECORDS, LOCAL),
      repertoire.sketches([(SKETCHES[0] ?? "").replace("S-0000000001", marker)], LOCAL),
      repertoire.sketchExpired(marker, TODAY),
      repertoire.myProposal(CONFIG, STORED_PROPOSAL.replace('"P-000000007z"', `"${marker}"`), IN_USE, LOCAL),
      repertoire.proposalView(STORED_PROPOSAL.replace("{", `{"${marker}":1,`), LOCAL),
      repertoire.approval(CONFIG, STORED_PROPOSAL, marker, [], LABELS, LOCAL),
      repertoire.publish(CONFIG, STORED_PROPOSAL, "public", { hash: marker, security: false, source: false, sites: [] }, [], LABELS, CONTEXT),
      repertoire.publish(CONFIG, STORED_PROPOSAL, "public", { hash: HASH.replace(/^.{14}/, "0".repeat(14)), security: false, source: false, sites: [] }, [], LABELS, CONTEXT),
      repertoire.withdraw(STORED_RECORD, marker as never, TODAY, LOCAL),
      repertoire.withdraw(STORED_RECORD.replace("Public lesson", marker), "privacy", TODAY, LOCAL),
    ];
    for (const r of answers) expect(JSON.stringify(r)).not.toContain(marker);
    expect(answers.map((r) => r.ok)).toEqual(answers.map(() => false));
  });

  it("never logs what it is given, whatever it answers", () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m));
    for (const x of Object.values(ENTRIES)) {
      x.call(goodArgs(x));
      x.call(goodArgs(x).map((a) => (typeof a === "string" ? `{${marker}` : a)));
      x.call(goodArgs(x).map(() => undefined));
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
