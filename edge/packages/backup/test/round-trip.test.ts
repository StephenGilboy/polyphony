// Every component's real database, copied and put back into an empty one.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { CELL_BYTES, COLUMNS_SQL, type ColumnRow, type D1Part, READ_BYTES, SCHEMA_SQL, type SchemaRow, planDump, planRestore, quoteName, readD1, tableRows, TooLarge, WARN_BYTES } from "../src/index.ts";
import { type Db, WITH_D1, d1Of, databases, dump, fermata, fugue, repertoire, restore, rows, without } from "./fixtures/world.ts";

const SUBJECT = "s".repeat(43);
const OLD = 1_700_000_000;

const SEED: Record<string, (db: Db) => Promise<void>> = {
  fermata: async (db) => {
    const now = Math.floor(Date.now() / 1000);
    await db.batch([
      db.prepare("INSERT INTO subjects VALUES (?, 'someone@example.com', ?)").bind(SUBJECT, OLD),
      db.prepare("INSERT INTO sign_in_links VALUES (?, 'someone@example.com', ?, NULL)").bind("a".repeat(64), now),
      db.prepare("INSERT INTO grants_sessions VALUES (?, ?, ?, 0)").bind("b".repeat(64), SUBJECT, now),
      db.prepare("INSERT INTO owner_sessions VALUES (?, ?, ?, 0, ?)").bind("4".repeat(64), SUBJECT, now, now),
      db.prepare("INSERT INTO owner_confirmations VALUES (?, ?, 'lessons_review', ?, '{}', ?, NULL, NULL)").bind("5".repeat(64), "4".repeat(64), "6".repeat(64), now),
      db.prepare("INSERT INTO grants_sessions VALUES (?, ?, ?, 1)").bind("7".repeat(64), SUBJECT, now),
      db.prepare("INSERT INTO owner_held_requests VALUES (?, ?, ?, ?, 'authenticator', 'totp', ?, 0, ?, 1, 0, NULL, NULL)").bind("8".repeat(32), "9".repeat(64), SUBJECT, "7".repeat(64), "3".repeat(64), now),
      db.prepare("INSERT INTO retired_refresh_tokens VALUES (?, 'grant-1', ?)").bind("c".repeat(64), now),
      db.prepare("INSERT INTO owner_totp_state VALUES (?, 59000000)").bind(SUBJECT),
      db.prepare("INSERT INTO owner_backup_sets VALUES (?, ?, ?, NULL)").bind("d".repeat(32), SUBJECT, OLD),
      db.prepare("INSERT INTO owner_backup_codes VALUES (?, ?, NULL, NULL)").bind("e".repeat(64), "d".repeat(32)),
      db.prepare("UPDATE owner_backup_codes SET spent_at = ?, spent_by = ?").bind(OLD, "f".repeat(32)),
      db.prepare("INSERT INTO owner_totp_enrolments VALUES (?, ?, ?, 'totp', ?, ?, ?, ?, NULL, NULL)").bind("1".repeat(32), SUBJECT, "2".repeat(64), "k".repeat(48), "i".repeat(16), "3".repeat(64), OLD),
      db.prepare("UPDATE owner_totp_enrolments SET confirmed_at = ?").bind(OLD + 1),
    ]);
    await without(db, "audit_log_time_is_now", `INSERT INTO audit_log (id, at, event, subject_id, grant_id) VALUES (41, ${OLD}, 'granted', '${SUBJECT}', 'grant-1')`);
    await without(db, "lockdown_events_time_is_now", `INSERT INTO lockdown_events (at, state, via) VALUES (${OLD}, 'on', 'web')`);
  },
  "motif-fugue": async (db) => {
    await db.batch([
      db.prepare("INSERT INTO notes VALUES ('n1', ?, 'h', ?, NULL)").bind("Ünïcode note — “quoted” 'n' \u{1F3B5}\nline two", OLD),
      db.prepare("INSERT INTO search (rowid, kind, key, version, text) VALUES (7, 'note', 'n1', 'h', 'Counterpoint in two voices')"),
      db.prepare("INSERT INTO search_notes VALUES ('n1', 'h')"),
      db.prepare("UPDATE index_state SET generation = 12"),
      db.prepare("INSERT INTO post_drafts VALUES ('draft', ?, 'h', ?, '0042', 'h')").bind("long ".repeat(50_000), OLD),
      db.prepare("INSERT INTO draft_codes VALUES ('0042', NULL), ('0007', ?)").bind(OLD),
      db.prepare("INSERT INTO responses (id, post, sender_key, row, disposition, arrived) VALUES ('r1', 'p', 'sender-1', '{}', 'kept', 1)"),
      db.prepare("INSERT INTO sends VALUES ('response', 'sender-1', 'p', 1)"),
    ]);
  },
  "motif-repertoire": async (db) => {
    const lesson = (id: string) => db.prepare("INSERT INTO lessons VALUES (?, '{}', 'public', 'published')").bind(id);
    await db.batch([
      lesson("first"), lesson("second"), lesson("third"),
      db.prepare("DELETE FROM lessons WHERE id = 'first'"),
      ...["second", "third"].map((id) => db.prepare("INSERT INTO lesson_search (rowid, id, text) VALUES ((SELECT rowid FROM lessons WHERE id = ?1), ?1, 'fence the ' || ?1)").bind(id)),
      db.prepare("INSERT INTO curation_log (id, at, request, subject, grant_id, action, target) VALUES (9, ?, 'r', ?, 'g', 'import', 'second')").bind(OLD, SUBJECT),
      db.prepare("INSERT INTO approval_requests VALUES ('h', ?, 'g', 't', '[]', 1, 0)").bind(SUBJECT),
    ]);
  },
};

const wipe = async (db: Db) => {
  const all = (await rows(db, "SELECT type, name FROM sqlite_master WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")) as { type: string; name: string }[];
  const drop = (kind: string, keep: (n: string) => boolean = () => true) => all.filter((r) => r.type === kind && keep(r.name)).map((r) => db.prepare(`DROP ${kind} ${quoteName(r.name)}`));
  await db.batch([...drop("trigger"), ...drop("table", (n) => !/_(data|idx|content|docsize|config)$/.test(n)), db.prepare("SELECT 1")]);
};

/** The component's database, migrated anew with its old data in it, and its twin with nothing at all. */
async function seeded(d: (typeof WITH_D1)[number]): Promise<{ db: Db; back: Db }> {
  const { db, back } = await databases(d);
  await wipe(db);
  await wipe(back);
  await applyD1Migrations(db, (env["TEST_MIGRATIONS"] as Record<string, unknown>)[d.component]);
  await SEED[d.component]?.(db);
  return { db, back };
}

describe.each(WITH_D1.map((d) => [d.component, d] as const))("Given %s's database with old data in it", (name, d) => {
  let db: Db, back: Db, part: D1Part;
  beforeEach(async () => {
    ({ db, back } = await seeded(d));
    part = await dump(d, db);
    await restore(part, back);
  });

  it("when its copy is restored into an empty database, then a copy of that is the same", async () => {
    const again = await dump(d, back);
    expect(again.tables).toEqual(part.tables);
    expect(again.sequence).toEqual(part.sequence);
    const named = (p: D1Part) => p.schema.map((r) => `${r.type} ${r.name} ${r.sql}`).toSorted();
    expect(named(again)).toEqual(named(part));
  });

  it("then every table left out is there and empty, and none of its rows were in the copy", async () => {
    for (const t of Object.keys(d1Of(d).leftOut)) {
      expect(part.tables.map((x) => x.name)).not.toContain(t);
      expect(await rows(back, `SELECT * FROM ${t}`)).toEqual([]);
    }
  });

  it("then its migrations are known to be applied, so a deploy adds only newer ones", async () => {
    await applyD1Migrations(back, (env["TEST_MIGRATIONS"] as Record<string, unknown>)[name]);
    expect((await dump(d, back)).tables).toEqual(part.tables);
  });
});

describe("Given restored databases", () => {
  const fresh = async (d: (typeof WITH_D1)[number]) => {
    const { db, back } = await seeded(d);
    await restore(await dump(d, db), back);
    return back;
  };

  it("Fermata's append-only rules are back in force, and Lockdown can be turned off and on again", async () => {
    const back = await fresh(fermata);
    await expect(back.prepare("UPDATE audit_log SET event = 'x'").run()).rejects.toThrow(/append-only/);
    await expect(back.prepare(`INSERT INTO audit_log (at, event, subject_id) VALUES (${OLD}, 'granted', '${SUBJECT}')`).run()).rejects.toThrow(/D1's own/);
    await back.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'web')").run();
    await back.prepare("INSERT INTO lockdown_events (state, via) VALUES ('on', 'web')").run();
    expect(await rows(back, "SELECT count(*) AS n FROM lockdown_events")).toEqual([{ n: 3 }]);
  });

  it("Fermata's next Audit entry follows the last one ever made", async () => {
    const back = await fresh(fermata);
    await back.prepare(`INSERT INTO audit_log (event, subject_id) VALUES ('granted', '${SUBJECT}')`).run();
    expect(await rows(back, "SELECT max(id) AS id FROM audit_log")).toEqual([{ id: 42 }]);
  });

  it("Fugue's search finds what it found before", async () => {
    expect(await rows(await fresh(fugue), "SELECT rowid AS id, key FROM search WHERE search MATCH 'voices'")).toEqual([{ id: 7, key: "n1" }]);
  });

  it("Repertoire's search rows still belong to their own Lessons, after an earlier Lesson was deleted", async () => {
    const back = await fresh(repertoire);
    expect(await rows(back, "SELECT l.id FROM lesson_search s JOIN lessons l ON l.rowid = s.rowid WHERE lesson_search MATCH 'third'")).toEqual([{ id: "third" }]);
  });
});

describe("Given values of every kind SQLite holds", () => {
  const store = { store: "d1", kind: "d1", binding: "DB", tables: ["odd", "bare", "pair", 'we"ird'], leftOut: {} } as const;
  /** A small seeded generator (mulberry32), so a failure can be run again. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const TEXTS = ["", "'", '"', "a'b''c", "NULL", "x'00'", "nul\0inside", "\u{1F3B5}", "\uFFFD\uFEFF", "\uFEFFbom", "9223372036854775807", "line\r\nline", "—", "%_\\", "?1"];
  const literal = (r: () => number): string => {
    const pick = Math.floor(r() * 5);
    if (pick === 0) return "NULL";
    if (pick === 1) return ["9223372036854775807", "-9223372036854775808", "9007199254740993", "0", String(Math.floor(r() * 1e9))][Math.floor(r() * 5)] ?? "0";
    if (pick === 2) return ["1.0", "0.1", "-1.5e300", "5e-324", "9e999", String(r())][Math.floor(r() * 6)] ?? "0.5";
    if (pick === 3) return `x'${Array.from({ length: Math.floor(r() * 9) }, () => Math.floor(r() * 256).toString(16).padStart(2, "0")).join("")}'`;
    const text = Array.from({ length: Math.floor(r() * 4) }, () => TEXTS[Math.floor(r() * TEXTS.length)] ?? "").join("");
    return `CAST(x'${Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("")}' AS TEXT)`;
  };

  it("when they are copied and restored, then every value, type and rowid is the same", async () => {
    const { db, back } = await databases(repertoire);
    const r = random(20261222);
    const compare = "SELECT rowid AS id, typeof(a) AS ta, hex(a) AS a, quote(a) AS qa, typeof(b) AS tb, hex(b) AS b, quote(b) AS qb FROM odd ORDER BY rowid";
    await wipe(db);
    await wipe(back);
    await db.batch([
      db.prepare("CREATE TABLE odd (a, b)"),
      db.prepare("CREATE TABLE bare (k TEXT PRIMARY KEY, n INTEGER) WITHOUT ROWID"),
      db.prepare('CREATE TABLE "we""ird" ("a ""b" TEXT, "select" REAL)'),
      db.prepare("CREATE TABLE pair (a INTEGER, b TEXT, PRIMARY KEY (a, b))"),
      db.prepare("CREATE VIEW both AS SELECT k FROM bare"),
      db.prepare("INSERT INTO pair (rowid, a, b) VALUES (40, 1, 'x')"),
      db.prepare("INSERT INTO bare VALUES ('k', 9223372036854775807)"),
      db.prepare(`INSERT INTO "we""ird" VALUES ('v', 0.1)`),
      ...Array.from({ length: 400 }, (_, i) => db.prepare(`INSERT INTO odd (rowid, a, b) VALUES (${i * 3 + 1}, ${literal(r)}, ${literal(r)})`)),
    ]);
    const { part } = await readD1(store, db);
    // Through JSON, as a sealed part goes.
    await restore(JSON.parse(JSON.stringify(part)) as D1Part, back);
    expect(await rows(back, compare)).toEqual(await rows(db, compare));
    expect(await rows(back, "SELECT k, CAST(n AS TEXT) AS n FROM bare")).toEqual([{ k: "k", n: "9223372036854775807" }]);
    expect(await rows(back, "SELECT rowid AS id, a, b FROM pair")).toEqual([{ id: 40, a: 1, b: "x" }]);
    expect(await rows(back, "SELECT k FROM both")).toEqual([{ k: "k" }]);
    expect((await readD1(store, back)).part.tables).toEqual(part.tables);
    await back.prepare("DROP VIEW both").run();
    await db.prepare("DROP VIEW both").run();
  });
});

describe("Given a database that isn't what the declaration says", () => {
  it("when it has a table nobody declared, then nothing is copied and the table is named", async () => {
    const { db } = await seeded(repertoire);
    await db.prepare("CREATE TABLE surprise (email TEXT)").run();
    await expect(readD1(d1Of(repertoire), db)).rejects.toThrow(/undeclared table surprise/);
  });

  it("when a table appears between the first look and the read, then the copy fails", async () => {
    const { db } = await seeded(fugue);
    let looks = 0;
    const racing = { prepare: (sql: string) => (sql === SCHEMA_SQL && ++looks === 2 ? db.prepare("SELECT 'table' AS type, 'new' AS name, NULL AS sql") : db.prepare(sql)), batch: (s: unknown[]) => db.batch(s) };
    await expect(readD1(d1Of(fugue), racing)).rejects.toThrow(/changed during the copy/);
  });

  /** `db`, whose measure is `answer`; it counts the batches that read rows. */
  const measuring = (db: Db, answer: unknown) => {
    const seen = { batches: 0 };
    return Object.assign(seen, {
      prepare: (sql: string) => (sql.endsWith(" AS measured") ? { all: async () => ({ results: [{ measured: answer }] }) } : db.prepare(sql)),
      batch: (s: unknown[]) => { seen.batches += 1; return db.batch(s); },
    });
  };

  it("when it is too large to read safely, or can't be measured, then it fails before reading a row, and well before that it says so", async () => {
    const { db } = await seeded(repertoire);
    const over = measuring(db, READ_BYTES + 1);
    await expect(readD1(d1Of(repertoire), over)).rejects.toBeInstanceOf(TooLarge);
    const unknown = measuring(db, undefined);
    await expect(readD1(d1Of(repertoire), unknown)).rejects.toThrow(/could not be measured/);
    expect([over.batches, unknown.batches]).toEqual([0, 0]);
    expect((await readD1(d1Of(repertoire), measuring(db, WARN_BYTES + 1))).nearLimit).toBe(true);
    expect((await readD1(d1Of(repertoire), measuring(db, WARN_BYTES))).nearLimit).toBe(false);
  });

  it.each(WITH_D1.map((d) => [d.component, d] as const))("%s: what is measured beforehand is every value read, in bytes, and an allowance for each", async (_, d) => {
    const { db } = await seeded(d);
    let measured = 0;
    const watching = {
      prepare: (sql: string) => {
        const s = db.prepare(sql);
        if (!sql.endsWith(" AS measured")) return s;
        return { all: async () => { const r = await s.all(); measured = Number(r.results[0]?.["measured"]); return r; } };
      },
      batch: (s: unknown[]) => db.batch(s),
    };
    await readD1(d1Of(d), watching);
    const schema = (await rows(db, SCHEMA_SQL)) as unknown as SchemaRow[];
    const { tables } = planDump(d1Of(d), schema, (await rows(db, COLUMNS_SQL)) as unknown as ColumnRow[]);
    let read = 0;
    for (const t of tables) {
      for (const row of await rows(db, t.sql)) {
        // Reals are measured as SQLite prints them, which is close to but not always the text that travels.
        for (const [i] of t.columns.entries()) read += CELL_BYTES + new TextEncoder().encode(String(row[`v${i}`] ?? "")).length;
      }
    }
    expect(read).toBeGreaterThan(0);
    expect(measured).toBe(read);
  });

  it("security: when a flood of sign-in requests fills Fermata's database, then its copy is made as before, because they aren't copied", async () => {
    const { db } = await seeded(fermata);
    const before = await readD1(d1Of(fermata), db);
    const now = Math.floor(Date.now() / 1000);
    const flood = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500)";
    await db.batch([
      db.prepare(`${flood} INSERT INTO sign_in_links SELECT printf('%064x', i), 'someone@example.com', ${now}, NULL FROM n`),
      db.prepare(`${flood} INSERT INTO sign_in_link_requests SELECT printf('%064x', i), printf('%.*c', 4096, 'x'), printf('%064x', i) FROM n`),
    ]);
    const [size] = await rows(db, "SELECT sum(length(auth_query)) AS n FROM sign_in_link_requests");
    expect(size?.["n"]).toBeGreaterThan(READ_BYTES);
    const after = await readD1(d1Of(fermata), db);
    expect(after).toEqual({ ...before, nearLimit: false });
  });

  it("when it has a virtual table or a rowid column this can't copy, then planning refuses", () => {
    const store = { store: "d1", kind: "d1", binding: "DB", tables: ["t"], leftOut: {} } as const;
    const schema = (sql: string): SchemaRow[] => [{ type: "table", name: "t", sql }];
    expect(() => planDump(store, schema("CREATE VIRTUAL TABLE t USING rtree(a, b, c)"), [])).toThrow(/virtual table/);
    expect(() => planDump(store, schema("CREATE TABLE t (rowid TEXT)"), [{ tbl: "t", name: "rowid", type: "TEXT", pk: 0, hidden: 0 }])).toThrow(/rowid/);
  });

  it("when a full-text table keeps its text elsewhere, then planning refuses", () => {
    const store = { store: "d1", kind: "d1", binding: "DB", tables: ["t"], leftOut: {} } as const;
    for (const option of ["content=''", 'content = "notes"']) expect(() => planDump(store, [{ type: "table", name: "t", sql: `CREATE VIRTUAL TABLE t USING fts5(content, x, ${option})` }], [])).toThrow(/elsewhere/);
    expect(() => planDump(store, [{ type: "table", name: "t", sql: "CREATE VIRTUAL TABLE t USING fts5(content, x)" }], [])).not.toThrow();
  });

  it("when a part's rows don't fit their columns, or hold a value of no known type, then no restore is planned", () => {
    const part = (row: unknown) => ({ v: 1, kind: "d1", store: "d1", schema: [{ type: "table", name: "x", sql: "CREATE TABLE x (a, b)" }], tables: [{ name: "x", columns: ["a", "b"], rows: [row] }], sequence: [] }) as unknown as D1Part;
    expect(planRestore(part(["1", null]))).toHaveLength(2);
    expect(() => planRestore(part(["1"]))).toThrow(/columns/);
    expect(() => planRestore(part(["1", ["z", "2"]]))).toThrow(/unknown type/);
  });

  it("when a value doesn't come back as text, or has a type SQLite doesn't have, then the read fails", () => {
    const plan = { name: "x", columns: ["a"], sql: "" };
    expect(() => tableRows(plan, [{ t0: "integer", v0: 5 }])).toThrow(/as text/);
    expect(() => tableRows(plan, [{ t0: "json", v0: "{}" }])).toThrow(/unknown type/);
  });

  it("when a part has rows for a table it doesn't define, then no restore is planned", () => {
    expect(() => planRestore({ v: 1, kind: "d1", store: "d1", schema: [], tables: [{ name: "x", columns: ["a"], rows: [["1"]] }], sequence: [] })).toThrow();
  });
});
