// FUG-0003 acceptance A7: the migrations, on the test's local D1.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, count, reset } from "./fixtures/world.ts";

beforeEach(reset);

const READS: [string, string][] = [
  ["notes", "SELECT id, body, body_sha256, published_at, unpublished_at FROM notes WHERE unpublished_at IS NULL LIMIT 10"],
  ["feed_log", "SELECT seq, feed_time, kind, slug, feed_revision, generation, item_id FROM feed_log ORDER BY seq DESC LIMIT 10"],
  ["responses", "SELECT row FROM responses WHERE post = 'x' AND featured = 1 ORDER BY arrived, id LIMIT 10"],
  ["reactions", "SELECT verified, reaction, COUNT(*) AS n FROM reactions WHERE post = 'x' GROUP BY verified, reaction LIMIT 10"],
  ["votes", "SELECT poll, verified, choice, COUNT(*) AS n FROM votes WHERE post = 'x' GROUP BY poll, verified, choice LIMIT 10"],
  ["muted_senders", "SELECT sender_key FROM muted_senders WHERE sender_key = 'x' LIMIT 1"],
  ["drop_counts", "SELECT COUNT(*) AS n FROM drop_counts WHERE sender_key = 'x' AND dropped_at > 0 LIMIT 1"],
  ["duplicate_keys", "SELECT key FROM duplicate_keys WHERE key = 'x' LIMIT 1"],
];

describe("acceptance: after the migrations", () => {
  it.each(READS)("the %s read the later stories make returns an empty set", async (_table, sql) => {
    const r = await DB.prepare(sql).all();
    const rows = r.results as Record<string, unknown>[];
    expect(rows.filter((x) => !("n" in x) || x["n"] !== 0)).toEqual([]);
  });

  it("every ordinary table is STRICT, and the FTS5 table's tokenizer is unicode61 remove_diacritics 2", async () => {
    const tables = (await DB.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string; sql: string }>()).results;
    // Left out: the FTS5 table and its shadow tables, SQLite's and D1's own, and the migrations record.
    const fts = new Set(["search", "search_data", "search_idx", "search_content", "search_docsize", "search_config"]);
    const ordinary = tables.filter((t) => !fts.has(t.name) && !t.name.startsWith("_cf_") && !t.name.startsWith("sqlite_") && t.name !== "d1_migrations");
    expect(ordinary.map((t) => t.name).sort()).toEqual(
      ["confirmations", "draft_codes", "draft_links", "drop_counts", "duplicate_keys", "feed_log", "index_state", "muted_senders", "notes", "page_drafts", "page_history", "page_index_state", "post_drafts", "post_history", "reactions", "responses", "search_notes", "search_posts", "search_state", "sends", "votes"].sort(),
    );
    for (const t of ordinary) expect(t.sql.trimEnd().endsWith("STRICT"), t.name).toBe(true);
    const search = await DB.prepare("SELECT sql FROM sqlite_master WHERE name = 'search'").first<{ sql: string }>();
    expect(search?.sql).toContain("fts5");
    expect(search?.sql).toContain("tokenize = 'unicode61 remove_diacritics 2'");
    expect(search?.sql).toMatch(/kind UNINDEXED,\s*key UNINDEXED,\s*version UNINDEXED,\s*text/);
  });

  it("the FTS5 tokenizer folds diacritics: café is found by cafe", async () => {
    await DB.prepare("INSERT INTO search (kind, key, version, text) VALUES ('note', 'n1', 'v', 'Un café noir.')").run();
    expect(await DB.prepare("SELECT key FROM search WHERE search MATCH ?1").bind('"cafe"').all()).toMatchObject({ results: [{ key: "n1" }] });
  });

  it("the feed log refuses a second entry for the same Post feed revision or the same Note, and takes two featured entries with one id", async () => {
    const ins = (seq: number, kind: string, slug: string | null, rev: number | null, id: string | null) =>
      DB.prepare("INSERT INTO feed_log (seq, feed_time, kind, slug, feed_revision, generation, item_id) VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6)").bind(seq, kind, slug, rev, rev === null ? null : 1, id);
    await ins(1, "post", "a", 1, null).run();
    await expect(ins(2, "post", "a", 1, null).run()).rejects.toThrow();
    await ins(3, "post", "a", 2, null).run();
    await ins(4, "note", null, null, "n1").run();
    await expect(ins(5, "note", null, null, "n1").run()).rejects.toThrow();
    await ins(6, "featured", null, null, "r1").run();
    await ins(7, "featured", null, null, "r1").run();
    expect(await count("feed_log")).toBe(5);
  });

  it("holds exactly one index_state row (generation 0) and one search_state row, and refuses a second", async () => {
    expect(await DB.prepare("SELECT id, generation FROM index_state").all()).toMatchObject({ results: [{ id: 1, generation: 0 }] });
    expect(await count("search_state")).toBe(1);
    await expect(DB.prepare("INSERT INTO index_state (id, generation) VALUES (2, 0)").run()).rejects.toThrow();
    await expect(DB.prepare("INSERT INTO search_state (id) VALUES (2)").run()).rejects.toThrow();
  });

  it("holds exactly one page_index_state row (generation 0), the Page index's own floor (FUG-0014), and refuses a second or a negative one", async () => {
    expect(await DB.prepare("SELECT id, generation FROM page_index_state").all()).toMatchObject({ results: [{ id: 1, generation: 0 }] });
    await expect(DB.prepare("INSERT INTO page_index_state (id, generation) VALUES (2, 0)").run()).rejects.toThrow();
    await expect(DB.prepare("UPDATE page_index_state SET generation = -1 WHERE id = 1").run()).rejects.toThrow();
  });

  it("applying the migrations twice is a no-op", async () => {
    const e = env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] };
    const before = (await DB.prepare("SELECT name FROM sqlite_master ORDER BY name").all<{ name: string }>()).results;
    await applyD1Migrations(DB, e.TEST_MIGRATIONS);
    expect((await DB.prepare("SELECT name FROM sqlite_master ORDER BY name").all<{ name: string }>()).results).toEqual(before);
    expect(await count("index_state")).toBe(1);
  });
});
