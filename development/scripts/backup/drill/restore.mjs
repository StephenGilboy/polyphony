// One component's copy, put back into the empty local stores of a scratch
// site and compared with what was opened. The rules for reading, judging and
// restoring a part are the backup package's own.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chooseCopy, decodePart, indexPath, liveEntries, open, partPath, planRestore, readD1, readKv, readR2, sha256 } from "../../../../edge/packages/backup/src/index.ts";
import { candidatesOf } from "../lib/copies.mjs";
import { migrationsDir } from "./site.mjs";
import { DrillError } from "./terminal.mjs";

/** The newest copy of a component that can be restored, its sealed parts read whole and each checked against the signed index. */
export async function fetchCopy({ bucket, files, environment, described, verifiers }) {
  const { component } = described;
  const candidates = await candidatesOf(bucket, files, environment, component, verifiers);
  const { chosen, passedOver } = chooseCopy(described, candidates);
  if (chosen === null) throw new DrillError(`no copy of ${component} can be restored: ${passedOver.map((p) => `${p.set}: ${p.reason}`).join("; ") || "there is none"}`);
  const sealed = await Promise.all(
    chosen.parts.map(async (p, i) => {
      const bytes = await bucket.get(partPath(chosen.set, component, i, p.store));
      if (bytes === null || (await sha256(bytes)) !== p.sha256) throw new DrillError(`the ${p.store} part of ${component}'s copy is not what was signed`);
      return { store: p.store, kind: p.kind, bytes };
    }),
  );
  const { kid } = JSON.parse(new TextDecoder().decode(await bucket.get(indexPath(chosen.set, component))));
  return { component, set: chosen.set, kid, tooLarge: chosen.tooLarge, sealedTo: chosen.sealedTo, passedOver, sealed };
}

/** Every part of a copy, opened in memory. */
export const openCopy = ({ sealed }, identity) => Promise.all(sealed.map(async (p) => decodePart(await open(p.bytes, identity), p)));

const loaders = {
  d1: async (db, part) => {
    await db.batch(planRestore(part).map((s) => (s.params.length === 0 ? db.prepare(s.sql) : db.prepare(s.sql).bind(...s.params))));
  },
  kv: async (kv, part, now) => {
    for (const e of liveEntries(part, now)) await kv.put(e.key, e.value, { ...(e.metadata === undefined ? {} : { metadata: e.metadata }), ...(e.expiration === undefined ? {} : { expiration: e.expiration }) });
  },
  r2: async (bucket, part) => {
    for (const e of part.entries) await bucket.put(e.key, e.value, { ...(e.http === undefined ? {} : { httpMetadata: e.http }), ...(e.custom === undefined ? {} : { customMetadata: e.custom }) });
  },
};
const readers = { d1: readD1, kv: readKv, r2: readR2 };

// A copy lists keys in the store's order and schema rows by rowid, and neither is part of what was restored.
const comparable = (part, now) => {
  const sorted = (list) => list.map((x) => JSON.stringify(x, (_, v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1))) : v))).toSorted();
  if (part.kind === "d1") return [sorted(part.schema.filter((r) => !r.name.startsWith("_cf_"))), part.tables.map((t) => [t.name, t.columns, sorted(t.rows)]), part.sequence];
  return sorted(part.kind === "kv" ? liveEntries(part, now) : part.entries);
};

/** Puts one store's part into its empty store and reads it back. Its error names the store, never what is in it. */
export async function restoreStore(store, declared, part, now) {
  if (part.kind !== declared.kind) throw new DrillError(`the ${declared.store} part is not the kind its Worker declares`);
  // The store's own error can quote a row or the copy's SQL.
  await loaders[declared.kind](store, part, now).catch(() => {
    throw new DrillError(`the ${declared.store} part could not be loaded into its store`);
  });
  const { part: back } = await readers[declared.kind](declared, store, now);
  if (JSON.stringify(comparable(back, now)) !== JSON.stringify(comparable(part, now))) throw new DrillError(`the ${declared.store} store isn't what its copy holds after the restore`);
}

/** One migration file's statements, split as SQLite reads them: a trigger's body holds semicolons of its own. */
export function statementsOf(sql) {
  const out = [];
  let current = "";
  let inTrigger = false;
  for (const token of sql.match(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|\w+|\s+|./g) ?? []) {
    if (token.startsWith("--") || token.startsWith("/*")) continue;
    current += token;
    if (/^\s*CREATE\s+(TEMP\w*\s+)?TRIGGER$/i.test(current)) inTrigger = true;
    if (token !== ";" || (inTrigger && !/\bEND\s*;$/i.test(current))) continue;
    out.push(current.trim());
    current = "";
    inTrigger = false;
  }
  if (current.trim() !== "") out.push(current.trim());
  return out;
}

/** Applies the repository's migrations that a database's own record doesn't list -> their names. */
export async function migrate(db, component) {
  await db.prepare("CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)").run();
  const done = new Set((await db.prepare("SELECT name FROM d1_migrations").all()).results.map((r) => r.name));
  const dir = migrationsDir(component);
  const applied = readdirSync(dir).filter((f) => f.endsWith(".sql") && !done.has(f)).toSorted();
  for (const f of applied) await db.batch([...statementsOf(readFileSync(join(dir, f), "utf8")).map((s) => db.prepare(s)), db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(f)]);
  return applied;
}
