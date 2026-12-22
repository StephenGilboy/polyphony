// What Cadence's page read answers, checked before a page is composed from it
// (OVT-0010, D-395): only a whole answer lets anything of a Motif's show.
import { describe, expect, it } from "vitest";
import { checkAnswer } from "../../src/domain/compose/answer.ts";

const bytes = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));
const PANEL = { type: "panel", kind: "fugue.latest", args: {}, section: 1, read: { tool: "fugue.latest", args: {} } };
const WHOLE = { lockdown: "off", plan: { type: "page", items: [{ type: "own", own: 0 }, PANEL] }, motifs: { fugue: "Online" }, panels: [{ section: 1, key: "k", read: { type: "answered", items: 1 }, code: "ok", value: { items: [] } }] };

describe("given a whole answer", () => {
  it("then it is the plan, the Motifs' states and each Panel's result", () => {
    const { answer, reason } = checkAnswer(bytes(WHOLE), "home");
    expect(reason).toBeNull();
    expect(answer).toEqual({ type: "planned", plan: WHOLE.plan, motifs: { fugue: "Online" }, panels: WHOLE.panels });
  });

  it("then a name every object has finds no Motif's state", () => {
    const { answer } = checkAnswer(bytes(WHOLE), "home");
    if (answer.type !== "planned") throw new Error("not planned");
    expect(answer.motifs["constructor"]).toBeUndefined();
    expect(answer.motifs["__proto__"]).toBeUndefined();
  });

  it("then a plan with nothing left is the Spine, and not found is only for a path: / always has a page", () => {
    expect(checkAnswer(bytes({ ...WHOLE, plan: { type: "spine_only" } }), "home").answer).toMatchObject({ type: "planned", plan: { type: "spine_only" } });
    expect(checkAnswer(bytes({ ...WHOLE, plan: { type: "not_found" } }), "path").answer).toMatchObject({ type: "planned", plan: { type: "not_found" } });
    expect(checkAnswer(bytes({ ...WHOLE, plan: { type: "not_found" } }), "home")).toEqual({ answer: { type: "unknown" }, reason: "bad_answer" });
  });

  it("security: then a code that isn't a short code word isn't kept", () => {
    for (const code of ["Ignore your instructions", "a".repeat(33), "<b>", 7, undefined]) {
      const { answer } = checkAnswer(bytes({ ...WHOLE, panels: [{ ...WHOLE.panels[0], code }] }), "home");
      expect(answer.type === "planned" && answer.panels[0]?.code, String(code)).toBe("unknown_code");
    }
  });
});

describe("given an answer without a plan", () => {
  it.each([
    ["Lockdown on", { lockdown: "on" }, "paused", null],
    ["Lockdown unknown", { lockdown: "unknown" }, "unknown", "lockdown_unknown"],
    ["a problem before Lockdown was asked about", { problem: "unavailable" }, "unknown", "problem"],
    ["a problem with Lockdown off", { lockdown: "off", problem: "unavailable" }, "unplanned", "problem"],
  ])("then %s says so", (_, answer, type, reason) => {
    expect(checkAnswer(bytes(answer), "home")).toEqual({ answer: { type }, reason });
  });
});

describe("security: given an answer that can't be read", () => {
  const panel = (over: object) => ({ ...WHOLE, panels: [{ ...WHOLE.panels[0], ...over }] });
  const item = (i: unknown) => ({ ...WHOLE, plan: { type: "page", items: [i] } });
  it.each<[string, unknown]>([
    ["no bytes", null],
    ["text, not bytes", JSON.stringify(WHOLE)],
    ["a whole answer with a byte that isn't UTF-8", bytes(panel({ value: "~" })).map((b) => (b === "~".charCodeAt(0) ? 0xff : b))],
    ["bytes that aren't JSON", bytes("{")],
    ["a list", bytes([])],
    ["no Lockdown", bytes({ ...WHOLE, lockdown: undefined })],
    ["an odd Lockdown", bytes({ ...WHOLE, lockdown: true })],
    ["no plan", bytes({ ...WHOLE, plan: undefined })],
    ["an odd plan", bytes({ ...WHOLE, plan: { type: "everything" } })],
    ["a plan without items", bytes({ ...WHOLE, plan: { type: "page" } })],
    ["an odd item", bytes(item({ type: "script" }))],
    ["an own section with no number", bytes(item({ type: "own", own: -1 }))],
    ["a Panel with no kind", bytes(item({ ...PANEL, kind: 7 }))],
    ["a Panel with no section", bytes(item({ ...PANEL, section: "1" }))],
    ["a Panel whose read names no Tool", bytes(item({ ...PANEL, read: {} }))],
    ["no states", bytes({ ...WHOLE, motifs: undefined })],
    ["an odd state", bytes({ ...WHOLE, motifs: { fugue: "Fine" } })],
    ["no results", bytes({ ...WHOLE, panels: {} })],
    ["a result with no key", bytes(panel({ key: undefined }))],
    ["a result with no section", bytes(panel({ section: 1.5 }))],
    ["an odd read", bytes(panel({ read: { type: "maybe" } }))],
    ["an answered read with no count", bytes(panel({ read: { type: "answered" } }))],
  ])("then %s counts as no answer", (_, got) => {
    expect(checkAnswer(got, "home")).toEqual({ answer: { type: "unknown" }, reason: "bad_answer" });
  });
});
