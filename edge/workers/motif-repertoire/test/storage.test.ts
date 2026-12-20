// REP-0003 (round 2, finding 2): storeRecord replaces a Lesson's rows,
// never appends, in one batch, keeping the lessons rowid.
import { beforeEach, describe, expect, it } from "vitest";
import { DB, lesson, put, reset, rowCounts, withdrawn } from "./fixtures/world.ts";

beforeEach(reset);

async function rowid(id: string): Promise<number | undefined> {
  return (await DB.prepare("SELECT rowid AS r FROM lessons WHERE id = ?").bind(id).first<{ r: number }>())?.r;
}

async function ftsRows(table: string, id: string): Promise<number> {
  return (await DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE id = ?`).bind(id).first<{ n: number }>())?.n ?? 0;
}

/** The ids a probe search finds in `table`, ranked, as PR 4's search will order them. */
async function probe(table: string, words: string): Promise<string[]> {
  const { results } = await DB.prepare(`SELECT l.id AS id FROM ${table} s JOIN lessons l ON l.rowid = s.rowid WHERE ${table} MATCH ? ORDER BY s.rank, l.id LIMIT 8`)
    .bind(words)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

describe("storeRecord", () => {
  it("given the same Record stored twice, then every table has the same rows as after once, and the rowid is unchanged", async () => {
    const old = await lesson({ n: 1, audience: "public" });
    const l = await lesson({ n: 2, audience: "public", themes: ["ci", "testing"], supersedes: [old] });
    const once = await rowCounts();
    const before = await rowid(l.id);
    await put(l.record);
    expect(await rowCounts()).toEqual(once);
    expect(await rowid(l.id)).toBe(before);
    expect(await ftsRows("lesson_search", l.id)).toBe(1);
    expect(await ftsRows("lesson_search_public", l.id)).toBe(1);
    expect(once).toEqual({ lessons: 2, links: 1, lesson_themes: 3, lesson_search: 2, lesson_search_public: 2 });
  });

  it("security: given a public Lesson re-stored as owner, then the public full-text table is as if it had never been public", async () => {
    const others = [];
    for (let n = 1; n <= 10; n++) others.push(await lesson({ n, audience: "public", learned: n % 2 === 0 ? "baseline baseline gate" : "baseline gate" }));
    const before = { rows: (await rowCounts()).lesson_search_public, page: await probe("lesson_search_public", "baseline") };
    const moved = await lesson({ n: 11, audience: "public", learned: "baseline baseline baseline baseline" });
    expect(await probe("lesson_search_public", "baseline")).toContain(moved.id);
    // The Owner narrows it (REP-0005's audience_set goes through this same store).
    const narrowed = await lesson({ n: 11, audience: "owner", learned: "baseline baseline baseline baseline" });
    expect(narrowed.id).toBe(moved.id);
    expect((await rowCounts()).lesson_search_public).toBe(before.rows);
    expect(await probe("lesson_search_public", "baseline")).toEqual(before.page);
    expect(before.page).toHaveLength(8);
    expect(await ftsRows("lesson_search", moved.id)).toBe(1);
  });

  it("given a withdrawal, then the Lesson leaves both full-text tables and lesson_themes, and keeps its lessons row", async () => {
    const l = await lesson({ n: 1, audience: "public", themes: ["ci", "testing"] });
    await withdrawn(l);
    expect(await ftsRows("lesson_search", l.id)).toBe(0);
    expect(await ftsRows("lesson_search_public", l.id)).toBe(0);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM lesson_themes WHERE id = ?").bind(l.id).first<{ n: number }>())?.n).toBe(0);
    expect((await DB.prepare("SELECT state FROM lessons WHERE id = ?").bind(l.id).first<{ state: string }>())?.state).toBe("withdrawn");
  });
});
