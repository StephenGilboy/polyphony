// ANT-0003 acceptance: antiphon.intake and the Vocabulary's home, through a
// real AntiphonMotif over local D1 (D-32).
import { checkVocabulary } from "@polyphony/antiphon";
import { beforeEach, describe, expect, it } from "vitest";
import { SAMPLE_VOCABULARY, body, call, reset, written } from "./fixtures/world.ts";

beforeEach(() => reset());

const NOT_TAKING = { kind: "err", code: "unavailable", message: "This switchboard is not taking Messages yet. Nothing was stored." };

describe("the shipped sample Vocabulary", () => {
  it("passes check_vocabulary, including its commercial licence request Category (D-103)", () => {
    const checked = checkVocabulary(SAMPLE_VOCABULARY);
    expect(checked.ok).toBe(true);
    expect(JSON.stringify(checked.ok ? checked.value : null)).toContain('"commercial_licence"');
  });
});

describe("antiphon.intake", () => {
  it("given a partial Message with no Category, answers the Categories and writes nothing", async () => {
    const r = await call("antiphon.intake", { request: "I'd like to talk." });
    const b = body<{ step: string; categories: { id: string }[] }>(r);
    expect(b.step).toBe("choose_category");
    expect(b.categories.map((c) => c.id)).toContain("commercial_licence");
    expect(await written()).toBe(0);
  });

  it("given a Category, answers its Intake form, open Fields and Closing line, and writes nothing", async () => {
    const r = await call("antiphon.intake", { category: "speaking", request: "A talk on agents." });
    const b = body<{ step: string; form: { category: string; fields: { id: string }[] }; gaps: { field: string }[]; closing: string }>(r);
    expect(b.step).toBe("form");
    expect(b.form.category).toBe("speaking");
    expect(b.form.fields.map((f) => f.id)).toEqual(["event", "date", "format"]);
    expect(b.gaps.map((g) => g.field)).toEqual(expect.arrayContaining(["name", "event", "date", "format"]));
    expect(b.closing).toBe("Thanks. If it fits, you'll hear back.");
    expect(await written()).toBe(0);
  });

  it("given no Vocabulary set, answers the fixed 'not taking Messages yet' and stores nothing (D-104)", async () => {
    await reset(null);
    expect(await call("antiphon.intake", { request: "Hello" })).toEqual(NOT_TAKING);
    expect(await written()).toBe(0);
  });

  it("given a refused answer, names the Field by its label and says what is accepted (D-123)", async () => {
    const r = await call("antiphon.intake", { category: "speaking", format: "by carrier pigeon", date: "2027-02-30" });
    expect(r.kind).toBe("err");
    const message = r.kind === "err" ? r.message : "";
    expect(r.kind === "err" && r.code).toBe("invalid_arguments");
    expect(message).toContain("Format is not one of the options: give one of: In person, Online.");
    expect(message).toContain("Date is not a real date: give a date as YYYY-MM-DD.");
    expect(message).not.toContain("pigeon");
    expect(await written()).toBe(0);
  });
});
