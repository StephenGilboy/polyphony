// Copying a D1 database and putting it back (OPS-0005). Pure: the shell runs
// what these functions plan.
//
// - Every value keeps its exact SQLite type. Integers and reals travel as
//   text, because a JavaScript number loses integers past 2^53. Text comes
//   back through the binding, which can only write valid UTF-8; text that
//   isn't would be copied changed, and nothing here can tell.
// - Every rowid is kept. Repertoire finds a Lesson's search row by its
//   Lesson's rowid, so a renumbered copy would look right and search wrong.
// - A full-text table is copied as its rows; SQLite makes its shadow tables
//   again.
// - Tables and rows go back before indexes and triggers: the append-only
//   triggers refuse old rows, as they should.
import type { D1Store } from "./declaration.ts";
import { BackupError } from "./error.ts";

export interface SchemaRow {
  readonly type: string;
  readonly name: string;
  readonly sql: string | null;
}
export interface ColumnRow {
  readonly tbl: string;
  readonly name: string;
  readonly type: string;
  readonly pk: number;
  readonly hidden: number;
}

/** null, text, or a tagged integer, real or blob (hex). */
export type Cell = null | string | readonly ["i" | "r" | "b", string];
export interface TableRows {
  readonly name: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
}
export interface D1Part {
  readonly v: 1;
  readonly kind: "d1";
  readonly store: string;
  readonly schema: readonly SchemaRow[];
  readonly tables: readonly TableRows[];
  /** AUTOINCREMENT's high-water marks, by table. */
  readonly sequence: readonly (readonly [string, string])[];
}

/** One statement; every parameter is text, which both the binding and D1's HTTP API carry exactly. */
export interface Statement {
  readonly sql: string;
  readonly params: readonly string[];
}

/** Wrangler's record of applied migrations: always copied, so a restored database gets only the newer ones. */
export const MIGRATIONS_TABLE = "d1_migrations";
const FTS5 = /^\s*CREATE\s+VIRTUAL\s+TABLE\s.*?\sUSING\s+fts5\b/is;
const FTS5_SHADOWS = ["_data", "_idx", "_content", "_docsize", "_config"];
const WITHOUT_ROWID = /\)[^)]*\bWITHOUT\s+ROWID\b[^)]*$/i;

export const SCHEMA_SQL = "SELECT type, name, sql FROM sqlite_master ORDER BY rowid";
export const COLUMNS_SQL =
  "SELECT m.name AS tbl, c.name, c.type, c.pk, c.hidden FROM sqlite_master AS m JOIN pragma_table_xinfo(m.name) AS c " +
  "WHERE m.type = 'table' AND m.name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY m.rowid, c.cid";

export function quoteName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** The tables a database really has, less SQLite's, Cloudflare's and full-text shadow tables. */
export function ownTables(schema: readonly SchemaRow[]): SchemaRow[] {
  const shadows = new Set(schema.filter((r) => FTS5.test(r.sql ?? "")).flatMap((r) => FTS5_SHADOWS.map((s) => r.name + s)));
  return schema.filter((r) => r.type === "table" && !/^(sqlite_|_cf_)/.test(r.name) && !shadows.has(r.name));
}

/** What the declaration and the database disagree about; empty when every table is spoken for. */
export function undeclaredTables(store: D1Store, schema: readonly SchemaRow[]): string[] {
  return ownTables(schema)
    .map((t) => t.name)
    .filter((n) => n !== MIGRATIONS_TABLE && !store.tables.includes(n) && !Object.hasOwn(store.leftOut, n));
}

export interface TableDump {
  readonly name: string;
  readonly columns: readonly string[];
  readonly sql: string;
}
export interface DumpPlan {
  readonly tables: readonly TableDump[];
  readonly hasSequence: boolean;
}

/** The SELECT for each copied table. Refuses a table nobody declared: its rows might be ones that must never be copied. */
export function planDump(store: D1Store, schema: readonly SchemaRow[], columns: readonly ColumnRow[]): DumpPlan {
  const unknown = undeclaredTables(store, schema);
  if (unknown.length > 0) throw new BackupError(`${store.store}: undeclared table ${unknown.join(", ")}`);
  const tables = ownTables(schema)
    .filter((t) => t.name === MIGRATIONS_TABLE || store.tables.includes(t.name))
    .map((t) => {
      const sql = t.sql ?? "";
      if (/^\s*CREATE\s+VIRTUAL\b/i.test(sql) && !FTS5.test(sql)) throw new BackupError(`${store.store}: ${t.name} is a virtual table this can't copy`);
      if (/\bcontent\s*=/i.test(sql) && FTS5.test(sql)) throw new BackupError(`${store.store}: ${t.name} keeps its text elsewhere, so its rows can't be copied`);
      const cols = columns.filter((c) => c.tbl === t.name && c.hidden === 0);
      const keys = cols.filter((c) => c.pk > 0);
      const rowidIsAColumn = keys.length === 1 && keys[0]?.type.toUpperCase() === "INTEGER";
      const names = cols.map((c) => c.name);
      if (names.some((n) => n.toLowerCase() === "rowid")) throw new BackupError(`${store.store}: ${t.name} has its own column named rowid`);
      const read = rowidIsAColumn || WITHOUT_ROWID.test(sql) ? names : ["rowid", ...names];
      const cells = read.map((n, i) => {
        const c = n === "rowid" ? "rowid" : quoteName(n);
        return `typeof(${c}) AS t${i}, CASE typeof(${c}) WHEN 'integer' THEN CAST(${c} AS TEXT) WHEN 'real' THEN quote(${c}) WHEN 'blob' THEN hex(${c}) ELSE ${c} END AS v${i}`;
      });
      return { name: t.name, columns: read, sql: `SELECT ${cells.join(", ")} FROM ${quoteName(t.name)}` };
    });
  return { tables, hasSequence: schema.some((r) => r.name === "sqlite_sequence") };
}

/**
 * What the planned SELECTs will return, measured before they are run: each
 * value's bytes as it travels (a blob as hex) and `perValue` more. Only the
 * copied tables count, so rows that are left out can't fill the limit.
 */
export function measureSql(plan: DumpPlan, perValue: number): string {
  const bytes = (column: string) => {
    const c = column === "rowid" ? "rowid" : quoteName(column);
    return `CASE typeof(${c}) WHEN 'blob' THEN 2 * length(${c}) ELSE coalesce(length(CAST(${c} AS BLOB)), 0) END`;
  };
  const table = (t: TableDump) => `(SELECT count(*) * ${t.columns.length * perValue} + coalesce(sum(${t.columns.map(bytes).join(" + ")}), 0) FROM ${quoteName(t.name)})`;
  return `SELECT ${plan.tables.map(table).join(" + ") || "0"} AS measured`;
}

const TAGS: Readonly<Record<string, "i" | "r" | "b">> = { integer: "i", real: "r", blob: "b" };

function cell(type: unknown, value: unknown): Cell {
  if (type === "null") return null;
  if (typeof value !== "string") throw new BackupError("a value did not come back as text");
  if (type === "text") return value;
  const tag = TAGS[String(type)];
  if (tag === undefined) throw new BackupError("a value has an unknown type");
  return [tag, value];
}

/** One table's rows as read by its planned SELECT. */
export function tableRows(plan: TableDump, rows: readonly Readonly<Record<string, unknown>>[]): TableRows {
  return { name: plan.name, columns: plan.columns, rows: rows.map((r) => plan.columns.map((_, i) => cell(r[`t${i}`], r[`v${i}`]))) };
}

/** How many rows of the component's own data a part holds: neither migration records nor rows a migration made. */
export function countRows(store: D1Store, tables: readonly TableRows[]): number {
  return tables.filter((t) => t.name !== MIGRATIONS_TABLE && !store.seeded?.includes(t.name)).reduce((n, t) => n + t.rows.length, 0);
}

/** Reads a pointer's floor from a live database (`Pointer.floor`). */
export const floorSql = (table: string): string => `SELECT CAST(generation AS TEXT) AS floor FROM ${quoteName(table)} WHERE id = 1`;

/** The same floor as a copy of the database holds it; 0 when the table isn't there yet. */
export function floorIn(part: D1Part, table: string): number {
  const t = part.tables.find((x) => x.name === table);
  const cell = t?.rows[0]?.[t.columns.indexOf("generation")];
  return Array.isArray(cell) ? Number(cell[1]) : 0;
}

const BINDS: Readonly<Record<string, string>> = { i: "CAST(? AS INTEGER)", r: "CAST(? AS REAL)", b: "unhex(?)" };

/** Everything that puts a part back into an empty database, in the only order its triggers allow. */
export function planRestore(part: D1Part): Statement[] {
  const plain = (sql: string): Statement => ({ sql, params: [] });
  const defined = part.schema.filter((r) => r.sql !== null && !r.name.startsWith("sqlite_"));
  const own = new Set(ownTables(part.schema).map((t) => t.name));
  const rows = part.tables.flatMap((t) => {
    if (!own.has(t.name)) throw new BackupError("a part has rows for a table it doesn't define");
    const into = `INSERT INTO ${quoteName(t.name)} (${t.columns.map((c) => (c === "rowid" ? c : quoteName(c))).join(", ")})`;
    return t.rows.map((r): Statement => {
      if (r.length !== t.columns.length) throw new BackupError("a row doesn't match its columns");
      const values = r.map((c) => {
        const bind = c === null ? "NULL" : typeof c === "string" ? "?" : BINDS[c[0]];
        if (bind === undefined) throw new BackupError("a value has an unknown type");
        return bind;
      });
      return { sql: `${into} VALUES (${values.join(", ")})`, params: r.flatMap((c) => (c === null ? [] : [typeof c === "string" ? c : c[1]])) };
    });
  });
  const later = (type: string) => defined.filter((r) => r.type === type).map((r) => plain(r.sql ?? ""));
  return [
    ...defined.filter((r) => own.has(r.name) && r.type === "table").map((r) => plain(r.sql ?? "")),
    ...rows,
    ...(part.schema.some((r) => r.name === "sqlite_sequence") ? [plain("DELETE FROM sqlite_sequence")] : []),
    ...part.sequence.map(([name, seq]): Statement => ({ sql: "INSERT INTO sqlite_sequence (name, seq) VALUES (?, CAST(? AS INTEGER))", params: [name, seq] })),
    ...later("index"),
    ...later("view"),
    ...later("trigger"),
  ];
}
