// Staging's Repertoire seed (REP-0007): the synthetic sample Lessons written
// straight into staging's D1 by the staging deploy, after Repertoire's
// migrations and before any Worker deploys (deploy/lib/workers.mjs). Each
// Lesson is one D1 request holding the Worker's own statement list
// (recordSql), its values bound, never quoted into SQL. Every statement
// replaces the Lesson's rows, so a second run changes nothing and a run that
// stopped halfway is repaired by the next; it also undoes a seeded Lesson
// withdrawn or narrowed by hand on staging.
//
// It never reads the Owner's Library config: config.json is synthetic and
// committed, and lessons.json is marked synthetic, which the core refuses in
// production.
import { readFileSync } from "node:fs";
import * as repertoire from "../../../../edge/packages/repertoire/src/node.ts";
import { recordSql } from "../../../../edge/workers/motif-repertoire/src/domain/record-sql.ts";
import { seedRecords } from "./records.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

/** The seed's Lessons as { id, record, indexed }, the same every run. */
export function stagingSeed() {
  return seedRecords(repertoire, read("./config.json"), JSON.parse(read("./lessons.json")));
}

/**
 * Writes the seed: write(statements) runs one Lesson's [sql, params] pairs as
 * one request and throws when it fails, which stops here. Refuses any
 * environment but staging before anything is made or written. Returns the
 * Lesson ids.
 */
export async function seedStaging({ env, write }) {
  if (env !== "staging") throw new Error("staging seed: refused: it writes to staging only");
  const lessons = stagingSeed();
  for (const l of lessons) await write(recordSql(l.record, l.indexed));
  return lessons.map((l) => l.id);
}
