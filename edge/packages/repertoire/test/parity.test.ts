// REP-0002 PR 4a: parity with repertoire-wasm's own tests. The shared
// fixture (crates/repertoire-wasm/tests/fixtures/repertoire_parity.json,
// written by repertoire-wasm's parity test) is read in place: every case's
// raw envelope is the same text here, inside workerd, and the package's
// function for that export answers the same value or error.
//
// The package takes the Worker's wires (viewer, ids, records, context) as
// values and the tick as a boolean, and stringifies them once. A case whose
// wire text isn't what JSON.stringify writes for its own value (a malformed
// list, a padded over-cap wire, a tick word other than `true`/`false`) can't
// be passed through the package unchanged; it is checked against the raw
// build only, and every export still has package cases.
import * as repertoire from "@polyphony/repertoire";
import { describe, expect, it } from "vitest";
import fixture from "../../../../crates/repertoire-wasm/tests/fixtures/repertoire_parity.json";
import * as raw from "../wasm/repertoire_wasm.js";

type OverCap = { over_cap: string; prefix: string };
type Arg = string | OverCap;
type Case = { name: string; entry: string; args: Arg[]; envelope: string };

const cases = fixture.cases as Case[];

/** The text an argument stands for: an over-cap one is padded to one byte over its cap. */
function resolve(arg: Arg): string {
  if (typeof arg === "string") return arg;
  const [entry, argument] = arg.over_cap.split(".") as [string, string];
  const cap = repertoire.limits().bytes[entry]?.[argument];
  if (cap === undefined) throw new Error(`no cap for ${arg.over_cap}`);
  return arg.prefix + " ".repeat(cap + 1 - arg.prefix.length);
}

/** Thrown when a case's wire text can't come from the package's own stringify. */
class NotAValue extends Error {}

const str = (v: unknown): string => v as string;
const env = (v: unknown): repertoire.EnvironmentWire => v as repertoire.EnvironmentWire;
/** A wire argument as the package takes it: the value whose JSON text is exactly the fixture's. */
function obj<T>(v: unknown): T {
  let value: unknown;
  try {
    value = JSON.parse(str(v));
  } catch {
    throw new NotAValue();
  }
  if (value === null || typeof value !== "object" || JSON.stringify(value) !== v) throw new NotAValue();
  return value as T;
}
/** The tick as the package takes it. */

/** The raw export's envelope (or limits()'s plain JSON). */
function rawCall(entry: string, a: string[]): string {
  const f = (raw as unknown as Record<string, (...args: string[]) => string>)[entry];
  if (f === undefined) throw new Error(`no raw export ${entry}`);
  return f(...a);
}

/** The package's answer for the same case. */
function packageCall(entry: string, a: string[]): unknown {
  switch (entry) {
    case "check_config":
      return repertoire.checkConfig(str(a[0]), env(a[1]));
    case "themes":
      return repertoire.themes(str(a[0]), obj(a[1]), env(a[2]));
    case "lessons":
      return repertoire.lessons(obj(a[0]), obj(a[1]), obj(a[2]), str(a[3]), env(a[4]));
    case "lookup":
      return repertoire.lookup(obj(a[0]), str(a[1]), obj(a[2]), env(a[3]));
    case "search_words":
      return repertoire.searchWords(str(a[0]));
    case "index_row":
      return repertoire.indexRow(str(a[0]), env(a[1]));
    case "search_scope":
      return repertoire.searchScope(obj(a[0]));
    case "framed_lessons":
      return repertoire.framedLessons(str(a[0]), obj(a[1]), obj(a[2]), obj(a[3]), str(a[4]), env(a[5]));
    case "framed_lookup":
      return repertoire.framedLookup(str(a[0]), obj(a[1]), str(a[2]), obj(a[3]), str(a[4]), env(a[5]));
    case "add_sketch":
      return repertoire.addSketch(str(a[0]), str(a[1]), obj(a[2]));
    case "sketches":
      return repertoire.sketches(obj(a[0]), env(a[1]));
    case "sketch_expired":
      return repertoire.sketchExpired(str(a[0]), str(a[1]));
    case "propose":
      return repertoire.propose(str(a[0]), str(a[1]), obj(a[2]), obj(a[3]), obj(a[4]));
    case "my_proposal":
      return repertoire.myProposal(str(a[0]), str(a[1]), obj(a[2]), env(a[3]));
    case "close_to_agents":
      return repertoire.closeToAgents(obj(a[0]), obj(a[1]), env(a[2]));
    case "proposal_summary":
      return repertoire.proposalSummary(str(a[0]), str(a[1]), obj(a[2]), obj(a[3]), obj(a[4]), obj(a[5]), env(a[6]));
    case "duplicate_words":
      return repertoire.duplicateWords(str(a[0]), env(a[1]));
    case "framed_proposal":
      return repertoire.framedProposal(str(a[0]), str(a[1]), obj(a[2]), obj(a[3]), env(a[4]));
    case "decline":
      return repertoire.decline(str(a[0]), str(a[1]) as repertoire.DeclineReason, env(a[2]));
    case "approval_form":
      return repertoire.approvalForm(str(a[0]), obj(a[1]), obj(a[2]), obj(a[3]), obj(a[4]), obj(a[5]), env(a[6]));
    case "audience_change":
      return repertoire.audienceChange(str(a[0]), str(a[1]), str(a[2]), obj(a[3]), env(a[4]));
    case "rewiden":
      return repertoire.rewiden(str(a[0]), str(a[1]), str(a[2]), obj(a[3]), obj(a[4]), env(a[5]));
    case "proposal_view":
      return repertoire.proposalView(str(a[0]), env(a[1]));
    case "approval":
      return repertoire.approval(str(a[0]), str(a[1]), str(a[2]), obj(a[3]), obj(a[4]), env(a[5]));
    case "publish":
      return repertoire.publish(str(a[0]), str(a[1]), str(a[2]), obj(a[3]), obj(a[4]), obj(a[5]), obj(a[6]));
    case "withdraw":
      return repertoire.withdraw(str(a[0]), str(a[1]) as repertoire.WithdrawalReason, str(a[2]), env(a[3]));
    default:
      throw new Error(`no package function for ${entry}`);
  }
}

describe("parity with repertoire-wasm's shared fixture", () => {
  it("has every case it says it has", () => {
    expect(fixture.count).toBeGreaterThan(0);
    expect(cases.length).toBe(fixture.count);
  });

  it("answers every case's envelope as the same text from the raw build", () => {
    for (const c of cases) {
      expect(rawCall(c.entry, c.args.map(resolve)), c.name).toBe(c.envelope);
    }
  });

  it("answers every case's value or error from the package's function", () => {
    const compared = new Map<string, number>();
    let skipped = 0;
    for (const c of cases) {
      const want = JSON.parse(c.envelope) as unknown;
      if (c.entry === "limits") {
        expect(repertoire.limits(), c.name).toEqual(want);
      } else if (c.entry !== "oversized") {
        let got: unknown;
        try {
          got = packageCall(c.entry, c.args.map(resolve));
        } catch (e) {
          if (!(e instanceof NotAValue)) throw e;
          skipped += 1;
          continue;
        }
        expect(got, c.name).toEqual(want);
      }
      compared.set(c.entry, (compared.get(c.entry) ?? 0) + 1);
    }
    // Every export but oversized (raw only) is compared through the package.
    const entries = new Set(cases.map((c) => c.entry));
    for (const entry of entries) expect(compared.get(entry) ?? 0, entry).toBeGreaterThan(0);
    expect(skipped).toBeLessThan(cases.length / 4);
  });
});

describe("the Owner's ticks cross as their own booleans", () => {
  function published(name: string) {
    const c = cases.find((c) => c.name === name);
    if (c === undefined) throw new Error("no fixture case");
    const a = c.args.map(resolve);
    const confirmed = obj<repertoire.ConfirmedWire>(a[3]);
    return (ticks: object) => repertoire.publish(str(a[0]), str(a[1]), str(a[2]), { ...confirmed, ...ticks }, obj(a[4]), obj(a[5]), obj(a[6]));
  }

  it.each([
    ["a flagged publish with the tick", "security", "security_unconfirmed"],
    ["a publish with a new source label and its tick", "source", "source_unconfirmed"],
  ])("%s is refused with false, and published with true", (name, tick, rule) => {
    const call = published(name);
    const refused = call({ [tick]: false });
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).toContain(rule);
    expect(call({ [tick]: true }).ok).toBe(true);
  });

  it("a publish with a new evidence site is refused without its name, and published with it", () => {
    const call = published("a publish with a new evidence site confirmed");
    const site = "githib.com";
    for (const sites of [[], [{ site: "github.com", kind: "new" }], [{ site, kind: "not_public" }]]) expect(JSON.stringify(call({ sites }))).toContain("site_unconfirmed");
    expect(call({ sites: [{ site, kind: "new" }] }).ok).toBe(true);
  });

  it.each(["security", "source"])("refuses a %s tick that isn't a boolean", (tick) => {
    const call = published("a publish with a new source label and its tick");
    for (const value of ["true", 1, null, undefined]) {
      expect(call({ [tick]: value })).toMatchObject({ ok: false, error: { detail: { argument: "confirmed" } } });
    }
  });
});
