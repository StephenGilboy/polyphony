// The few D1 methods the Worker's store calls, over Node's own SQLite with
// the Worker's own migrations (REP-0006). So which Lessons a search finds,
// and in what order, is the Worker's SQL and not a copy of it.
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import type { D1Database, D1PreparedStatement } from "../src/shell/storage.ts";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

interface Statement extends D1PreparedStatement {
  now(): { results: unknown[] };
}

/** An empty database with every migration applied, as D1 answers. */
export function openDatabase(): D1Database {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  const prepared = new Map<string, StatementSync>();
  const statement = (sql: string) => prepared.get(sql) ?? prepared.set(sql, db.prepare(sql)).get(sql)!;
  const prepare = (sql: string, values: readonly unknown[]): Statement => {
    const now = () => ({ results: statement(sql).all(...(values as SQLInputValue[])) });
    return {
      now,
      bind: (...given) => prepare(sql, given),
      first: async <T>() => (now().results[0] ?? null) as T | null,
      all: async <T>() => now() as { results: T[] },
      run: async () => now(),
    };
  };
  return {
    prepare: (sql) => prepare(sql, []),
    // One transaction, as a D1 batch is.
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((s) => (s as Statement).now());
        db.exec("COMMIT");
        return results;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
