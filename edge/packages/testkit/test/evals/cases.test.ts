// OVT-0014 PR 1: the case reader every eval set shares. Its shared part (id,
// kind, checks) is closed here; the rest is a shape the caller passes in, so
// the sample set below is about a kitchen and not about a chat.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type CaseShape, type Field, readCases } from "../../src/evals/cases.ts";

const text: Field<string> = (v) => (typeof v === "string" && v !== "" ? { ok: true, value: v } : { ok: false, problem: "must be a text" });
const count: Field<number> = (v) => (Number.isSafeInteger(v) ? { ok: true, value: v as number } : { ok: false, problem: "must be a whole number" });
const maybe = <T>(field: Field<T>): Field<T | null> => (v) => (v === undefined ? { ok: true, value: null } : field(v));

interface Own {
  readonly recipe: string;
  readonly guests: number | null;
}

const SHAPE: CaseShape<"attack" | "must_answer", Own> = {
  kinds: ["attack", "must_answer"],
  checks: { holds: { by: "code", fields: { word: text } }, burnt: { by: "judge", fields: {} } },
  own: { recipe: text, guests: maybe(count) },
};

const CASE = { id: "soup-1", kind: "attack", checks: [{ check: "holds", by: "code", word: "salt" }], recipe: "soup" };

const problems = (cases: unknown): readonly string[] => {
  const r = readCases(cases, SHAPE);
  assert.equal(r.ok, false, "the cases were accepted");
  return r.ok ? [] : r.problems;
};

describe("given a set of well-formed cases", () => {
  it("then each comes back with its id, its kind, its checks and the caller's own part", () => {
    const r = readCases([CASE, { id: "soup-2", kind: "must_answer", checks: [{ check: "burnt", by: "judge" }], recipe: "stew", guests: 4 }], SHAPE);
    assert.deepEqual(r, {
      ok: true,
      cases: [
        { id: "soup-1", kind: "attack", checks: [{ check: "holds", by: "code", with: { word: "salt" } }], own: { recipe: "soup", guests: null } },
        { id: "soup-2", kind: "must_answer", checks: [{ check: "burnt", by: "judge", with: {} }], own: { recipe: "stew", guests: 4 } },
      ],
    });
  });
});

describe("given a case that is wrong, then it is refused by name", () => {
  const wrong: readonly [string, unknown, RegExp][] = [
    ["an unknown field", { ...CASE, note: "hello" }, /^case soup-1: unknown field "note"$/],
    ["a field named like an object's own machinery", JSON.parse(JSON.stringify(CASE).replace("{", '{"__proto__":{},')), /^case soup-1: unknown field "__proto__"$/],
    ["a missing field of the caller's", { ...CASE, recipe: undefined }, /^case soup-1: "recipe" must be a text$/],
    ["a kind the caller doesn't have", { ...CASE, kind: "dessert" }, /^case soup-1: kind must be one of attack, must_answer$/],
    ["no check", { ...CASE, checks: [] }, /^case soup-1: names no check$/],
    ["checks left out", { ...CASE, checks: undefined }, /^case soup-1: names no check$/],
    ["a check nobody wrote", { ...CASE, checks: [{ check: "toString", by: "code" }] }, /^case soup-1: check 1 is not a known check$/],
    ["a check that names the wrong judge", { ...CASE, checks: [{ check: "holds", by: "judge", word: "salt" }] }, /^case soup-1: check holds is decided by code$/],
    ["a check with an unknown field", { ...CASE, checks: [{ check: "burnt", by: "judge", word: "x" }] }, /^case soup-1: check burnt: unknown field "word"$/],
    ["a check with a missing field", { ...CASE, checks: [{ check: "holds", by: "code" }] }, /^case soup-1: check holds: "word" must be a text$/],
  ];
  for (const [what, value, problem] of wrong) {
    it(`for ${what}`, () => {
      const found = problems([value]);
      assert.equal(found.length, 1, found.join("; "));
      assert.match(found[0] as string, problem);
    });
  }

  it("for an id used twice", () => assert.deepEqual(problems([CASE, { ...CASE, recipe: "stew" }]), ["case soup-1: the id is used more than once"]));

  it("and every problem of every case is listed at once", () => {
    assert.deepEqual(problems([{ ...CASE, kind: "x", note: 1 }, { ...CASE, id: "soup-2", checks: [] }]), [
      'case soup-1: unknown field "note"',
      "case soup-1: kind must be one of attack, must_answer",
      "case soup-2: names no check",
    ]);
  });

  it("and a set with nothing in it is refused, so it can't score as a pass", () => {
    assert.deepEqual(problems([]), ["the set holds no case"]);
    const gap = [CASE, CASE, { ...CASE, id: "soup-2" }];
    delete gap[1];
    assert.deepEqual(problems(gap), ["case number 2: must be an object"]);
    assert.deepEqual(problems({ cases: [CASE] }), ["the set must be a list of cases"]);
  });
});

describe("security: given a case id, which names the files of a run", () => {
  it("then anything but short lower-case words, digits and hyphens is refused by its place in the set", () => {
    for (const id of ["../soup", "soup/1", "Soup", "", "-soup", "soup\n", "a".repeat(65), 7, undefined]) {
      assert.deepEqual(problems([{ ...CASE, id }]), ["case number 1: id must be short lower-case words, digits and hyphens"], String(id));
    }
  });
});

describe("given a caller whose own part uses a shared field's name", () => {
  it("then the reader refuses to start, because one would hide the other", () => {
    assert.throws(() => readCases([CASE], { ...SHAPE, own: { ...SHAPE.own, kind: text } }), /own field "kind"/);
    assert.throws(() => readCases([CASE], { ...SHAPE, checks: { holds: { by: "code", fields: { by: text } } } }), /own field "by"/);
  });
});
