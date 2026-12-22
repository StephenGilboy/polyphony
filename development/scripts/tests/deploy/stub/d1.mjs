// The deploy suite's fake `wrangler d1 execute --json --command <sql>`
// (FER-0004): runs the statements as one transaction against a SQLite file
// ($FAKE_D1) holding Fermata's migrations, as real D1 would against
// polyphony-fermata-staging (or Fugue's, FUG-0011; Repertoire's, REP-0007), and prints wrangler's JSON (one result per
// statement). A refused statement rolls the batch back and exits 1.
// Usage: d1.mjs <repo> <wrangler args...>
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [repo, ...args] = process.argv.slice(2);
const sql = args[args.indexOf("--command") + 1];
const file = process.env.FAKE_D1;
if (!file || typeof sql !== "string") {
  console.error("d1 stub: needs FAKE_D1 and --command");
  process.exit(2);
}
// Fugue's (FUG-0011) and Repertoire's (REP-0007 PR 2: staging prepares it) D1s are their own files, holding their own migrations.
const worker = ["motif-fugue", "motif-repertoire"].find((w) => args.some((a) => a.includes(`/${w}/`))) ?? "fermata";
const path = worker === "fermata" ? file : file.replace(/\.sqlite$/, `${worker.replace("motif", "")}.sqlite`);
const fresh = !existsSync(path);
const db = new DatabaseSync(path);
if (fresh) {
  const dir = join(repo, `edge/workers/${worker}/migrations`);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
}
const out = [];
db.exec("BEGIN");
try {
  for (const s of sql.split(";\n")) out.push({ results: db.prepare(s).all(), success: true, meta: {} });
  db.exec("COMMIT");
} catch {
  db.exec("ROLLBACK");
  console.error("d1 stub: a statement was refused");
  process.exit(1);
}
process.stdout.write(JSON.stringify(out));
