// REP-0020: the words of a refused import, from core errors made here. The
// flow over real D1 is curation.test.ts's.
import { describe, expect, it } from "vitest";
import schema from "../../../../crates/repertoire-core/schema/repertoire_error.schema.json" with { type: "json" };
import { FIXES, GENERAL_FIX, MAX_NAMED, MAX_NAMED_PER_PROPOSAL, type RefusedProposal, importRefused, refusedByForm, refusedProposal } from "../src/domain/refusals.ts";
import { body } from "./fixtures/world.ts";

type Entry = { proposal: number; problems: { path: string; rule: string; fix: string }[]; more?: number };

const refusal = (count: number, rule = "empty") => ({ type: "Refused", detail: { argument: "proposal", problems: Array.from({ length: count }, (_, i) => ({ path: `$.themes[${i}]`, rule })) } });

function refused(index: number, count: number, rule?: string): RefusedProposal {
  const r = refusedProposal(index, refusal(count, rule));
  if (r === undefined) throw new Error("not a refusal");
  return r;
}

const entriesOf = (all: readonly [RefusedProposal, ...RefusedProposal[]]) => body<{ refused: Entry[] }>(importRefused(all).result).refused;

describe("the sentence for each rule", () => {
  it("is there for exactly the rules the core can name, each one short sentence or two in fixed words", () => {
    const rules = schema.$defs.Rule.oneOf.map((r) => r.const);
    expect(rules.length).toBeGreaterThan(50);
    expect(Object.keys(FIXES).sort()).toEqual(rules.sort());
    for (const [rule, fix] of Object.entries(FIXES)) expect(fix, rule).toMatch(/^[A-Z#][^\n]{10,290}\.$/);
  });

  it("is a general one for a rule this build doesn't know", () => {
    expect(refused(0, 1, "a_later_rule").problems).toEqual([{ path: "$.themes[0]", rule: "a_later_rule", fix: GENERAL_FIX }]);
    expect(refused(0, 1, "constructor").problems[0]?.fix).toBe(GENERAL_FIX);
  });
});

describe("how many problems an answer names", () => {
  it("is all of them up to the cap for one Proposal, then how many more it has", () => {
    const [exact, over] = entriesOf([refused(0, MAX_NAMED_PER_PROPOSAL), refused(1, MAX_NAMED_PER_PROPOSAL + 1)]);
    expect(exact?.problems).toHaveLength(MAX_NAMED_PER_PROPOSAL);
    expect(exact).not.toHaveProperty("more");
    expect(over?.problems).toHaveLength(MAX_NAMED_PER_PROPOSAL);
    expect(over?.more).toBe(1);
  });

  it("stops at the cap for the whole answer, and still names every refused Proposal", () => {
    const full = MAX_NAMED / MAX_NAMED_PER_PROPOSAL;
    const entries = entriesOf([refused(0, MAX_NAMED_PER_PROPOSAL), ...Array.from({ length: full }, (_, i) => refused(i + 1, MAX_NAMED_PER_PROPOSAL))]);
    expect(entries.map((e) => e.proposal)).toEqual(Array.from({ length: full + 1 }, (_, i) => i + 1));
    expect(entries.flatMap((e) => e.problems)).toHaveLength(MAX_NAMED);
    expect(entries.at(-1)).toEqual({ proposal: full + 1, problems: [], more: MAX_NAMED_PER_PROPOSAL });
  });
});

describe("a Proposal with more problems than the core lists", () => {
  const cutShort = (index: number, count: number): RefusedProposal => {
    const r = refused(index, count);
    return { ...r, problems: [...r.problems, ...refused(index, 1, "too_many_problems").problems] };
  };

  it("says so as its last problem, and counts only the real ones as more", () => {
    const [entry] = entriesOf([cutShort(0, 63)]);
    expect(entry?.problems).toHaveLength(MAX_NAMED_PER_PROPOSAL);
    expect(entry?.problems.at(-1)).toMatchObject({ rule: "too_many_problems", fix: FIXES.too_many_problems });
    expect(entry?.more).toBe(63 - (MAX_NAMED_PER_PROPOSAL - 1));
  });

  it("stays within the cap for the whole answer", () => {
    const entries = entriesOf([cutShort(0, 63), ...Array.from({ length: 6 }, (_, i) => cutShort(i + 1, 63))]);
    expect(entries.flatMap((e) => e.problems)).toHaveLength(MAX_NAMED);
    expect(entries.at(-1)).toEqual({ proposal: 7, problems: [], more: 63 });
  });
});

describe("what counts as a refusal", () => {
  it("is only the core's Refused: a stored value it refuses, a size or a fault stays an error for the caller to map", () => {
    for (const type of ["StoredInvalid", "TooLarge", "InvalidWire", "Internal"]) {
      expect(refusedProposal(0, { type }), type).toBeUndefined();
      expect(refusedByForm(0, { type }), type).toBeUndefined();
    }
  });

  it("names the whole Proposal for a problem the approval form found", () => {
    expect(refusedByForm(2, refusal(1, "link_outside_evidence"))).toMatchObject({ proposal: 3, problems: [{ path: "$", rule: "link_outside_evidence" }] });
  });
});
