// REP-0007 PR 2: staging's seed, as the staging deploy writes it, on real
// local D1. The seed's own builder and samples (development/live/repertoire/
// staging-seed/) are taken through this Worker's binding, and recordSql's
// pairs are run as D1's HTTP API runs them (each statement's values bound),
// then compared with storeRecord's rows and read through the Motif.
import * as repertoire from "@polyphony/repertoire";
import { beforeEach, describe, expect, it } from "vitest";
import config from "../../../../development/live/repertoire/staging-seed/config.json";
import samples from "../../../../development/live/repertoire/staging-seed/lessons.json";
import { TEST_CONFIG } from "./fixtures/config.ts";
import { type SeedRecord, seedRecords } from "../../../../development/live/repertoire/staging-seed/records.mjs";
import { TOOL_READ, TOOL_SEARCH } from "../src/domain/manifest.ts";
import { recordSql } from "../src/domain/record-sql.ts";
import { DB, OWNER, body, call, put, reset, store, textOf } from "./fixtures/world.ts";

const seed = seedRecords(repertoire, JSON.stringify(config), samples);
const [first, ownerOnly, later] = seed as [SeedRecord, SeedRecord, SeedRecord];

/** What seed.mjs sends: one batch of bound pairs a Lesson. */
async function writeSeed(): Promise<void> {
  for (const l of seed) await DB.batch(recordSql(l.record, l.indexed).map(([sql, params]) => DB.prepare(sql).bind(...params)));
}

/** Every row of every Library table, rowids included. */
async function rows(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const [t, columns] of [
    ["lessons", "rowid, id, record, audience, state"],
    ["links", "from_id, to_id, from_audience"],
    ["lesson_themes", "id, theme"],
    ["lesson_search", "rowid, id, text"],
    ["lesson_search_public", "rowid, id, text"],
  ] as const) {
    out[t] = (await DB.prepare(`SELECT ${columns} FROM ${t} ORDER BY 1, 2 LIMIT 100`).all()).results;
  }
  return out;
}

beforeEach(reset);

describe("staging's seed", () => {
  it("given the seed written with the Worker's statement list, then its rows are the ones storeRecord writes for the same Records, both full-text tables included", async () => {
    await writeSeed();
    const seeded = await rows();
    await reset();
    for (const l of seed) await store.storeRecord(l.record, l.indexed);
    expect(await rows()).toEqual(seeded);
    expect(seeded["lessons"]).toHaveLength(3);
    expect(seeded["lesson_search"]).toHaveLength(3);
    expect(seeded["lesson_search_public"]).toHaveLength(2);
    expect(seeded["lesson_themes"]).toHaveLength(4);
    expect(seeded["links"]).toEqual([{ from_id: later.id, to_id: first.id, from_audience: "public" }]);
  });

  it("given the seed written twice, then the second run changes nothing", async () => {
    await writeSeed();
    const once = await rows();
    await writeSeed();
    expect(await rows()).toEqual(once);
  });

  it("given a seeded Lesson withdrawn or narrowed by hand, then the next run puts it back", async () => {
    await writeSeed();
    const once = await rows();
    const gone = repertoire.withdraw(first.record, "mistaken", samples.today, "staging");
    const narrowed = repertoire.audienceChange(TEST_CONFIG, later.record, "owner", { themes: [], labels: [], sites: [] }, "staging");
    if (!gone.ok || !narrowed.ok || !("stored_record" in narrowed.value)) throw new Error("the binding refused");
    await put(gone.value.stored_record);
    await put(narrowed.value.stored_record as string);
    expect(await rows()).not.toEqual(once);
    await writeSeed();
    expect(await rows()).toEqual(once);
  });

  it("security: given a Visitor, then the public samples are read and found with their Source, and the Owner-only one is not found; the Owner reads it", async () => {
    await writeSeed();
    const read = body<{ result: string; text: string }>(await call(TOOL_READ, { id: first.id }));
    expect(read.result).toBe("found");
    expect(read.text).toContain("Sample: run the slow checks before every merge");
    expect(read.text).toContain("Sample project");
    const page = body<{ found: { id: string }[] }>(await call(TOOL_SEARCH, { words: "sample" }));
    expect(page.found.map((f) => f.id).sort()).toEqual([first.id, later.id]);
    expect(textOf(await call(TOOL_READ, { id: ownerOnly.id }))).toBe('{"result":"not_found"}');
    expect(textOf(await call(TOOL_READ, { id: ownerOnly.id }, OWNER))).toContain("keep a rollback note");
  });
});

describe("recordSql", () => {
  it("security: given any Record, then its values travel only as bound parameters, one for each placeholder", () => {
    for (const l of seed) {
      for (const [sql, params] of recordSql(l.record, l.indexed)) {
        expect(sql.match(/\?/g)).toHaveLength(params.length);
        expect(sql).not.toContain(l.id);
        expect(sql).not.toContain("ample");
      }
    }
  });
});
