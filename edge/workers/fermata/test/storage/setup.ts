// Applies Fermata's migrations to the test D1 before each storage test file
// (an applied migration is recorded and never applied twice), then gives
// every test a fresh store: the Workers pool keeps D1 for a whole file, and
// the Audit log refuses deletes, so the tables are dropped (their triggers
// and indexes with them) and the migrations' statements run again. Test
// code only: Fermata's own code never issues DDL.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

type Statement = { run(): Promise<unknown> };
const e = env as unknown as {
  DB: { prepare(q: string): Statement; batch(s: Statement[]): Promise<unknown> };
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
};
await applyD1Migrations(e.DB, e.TEST_MIGRATIONS);

const TABLES = ["audit_log", "last_used", "subjects", "sign_in_links"];

beforeEach(async () => {
  await e.DB.batch(TABLES.map((t) => e.DB.prepare(`DROP TABLE IF EXISTS ${t}`)));
  for (const m of e.TEST_MIGRATIONS) for (const q of m.queries) await e.DB.prepare(q).run();
});
