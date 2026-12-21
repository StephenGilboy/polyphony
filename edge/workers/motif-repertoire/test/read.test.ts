// REP-0003 acceptance: repertoire.read over published, superseded and
// withdrawn Lessons, and the empty Library. Lessons are made through the
// binding and stored with storeRecord.
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_READ } from "../src/domain/manifest.ts";
import { MISSING_ID, OWNER, body, call, lesson, reset, textOf, withdrawn } from "./fixtures/world.ts";

beforeEach(reset);

type Found = { result: "found"; view: Record<string, unknown>; text: string };

describe("repertoire.read", () => {
  it("given a Lesson id, then the whole Lesson is returned as structured content with the Library framing line, the content licence and the Source line", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Baseline first" });
    const a = body<Found>(await call(TOOL_READ, { id: l.id }));
    expect(a.result).toBe("found");
    expect(a.view).toMatchObject({ state: "published", id: l.id, text: { title: "Baseline first", source_label: "Example project" } });
    const [framing] = a.text.split("\n");
    expect(framing?.length).toBeGreaterThan(0);
    expect(a.text).toContain("Example licence 1.0");
    expect(a.text).toContain("Example project");
    expect(a.text.indexOf("Example licence 1.0")).toBeGreaterThan(a.text.indexOf(framing ?? ""));
  });

  it("given a superseded Lesson, when read, then its state and the pointer to the Lesson that supersedes it are shown", async () => {
    const old = await lesson({ n: 1, audience: "public", title: "Old way" });
    const now = await lesson({ n: 2, audience: "public", title: "New way", supersedes: [old] });
    const a = body<Found>(await call(TOOL_READ, { id: old.id }));
    expect(JSON.stringify(a.view)).toContain(now.id);
    const b = body<Found>(await call(TOOL_READ, { id: now.id }));
    expect(JSON.stringify(b.view)).toContain(old.id);
  });

  it("given a withdrawn Lesson, when read, then its state is shown and it has no text", async () => {
    const l = await withdrawn(await lesson({ n: 1, audience: "public", title: "Gone lesson", learned: "Unique withdrawn words." }));
    const r = await call(TOOL_READ, { id: l.id });
    const a = body<Found>(r);
    expect(a.view).toMatchObject({ state: "withdrawn", id: l.id });
    expect(textOf(r)).not.toContain("Gone lesson");
    expect(textOf(r)).not.toContain("Unique withdrawn words");
  });

  it("given a Library with nothing published, when called with any id, then the answer is the same bytes as for a missing id", async () => {
    const empty = textOf(await call(TOOL_READ, { id: "L-0000000001" }));
    expect(empty).toBe('{"result":"not_found"}');
    await lesson({ n: 5, audience: "public" });
    expect(textOf(await call(TOOL_READ, { id: MISSING_ID }))).toBe(empty);
    expect(textOf(await call(TOOL_READ, { id: "L-0000000001" }, OWNER))).toBe(empty);
  });

  it("answers an id that isn't a Lesson id as invalid_arguments", async () => {
    expect(await call(TOOL_READ, { id: "not-an-id" })).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });
});
