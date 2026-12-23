// Fermata's tests (FER-0001). Three Workers projects run the same Worker
// under each environment its wrangler.jsonc names, each with its own
// synthetic pepper, Owner and lifetimes from test/fixtures/config.ts (taken
// from D-207's vectors; nothing committed in wrangler.jsonc). A Node project
// runs the production bundle and the repo's config checks, which spawn
// wrangler. Fermata's suite is small, so it runs one file at a time: the
// gate runs every package's tests at once, and Fermata shouldn't take the
// CPU the heavier suites' timed tests need.
//
// Storage (FER-0002): every Workers project gets real local D1 with
// Fermata's migrations applied by test/storage/setup.ts; the storage tests
// run in the staging project, and test/storage/node/ in the Node project.
import { join } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { type Env, fermataBindings } from "./test/fixtures/config.ts";

const migrations = await readD1Migrations(join(import.meta.dirname, "migrations"));

function workers(name: string, environment: Env, include: string[]) {
  const wrangler = environment === "local" ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  const bindings = { ...fermataBindings(environment), TEST_MIGRATIONS: migrations };
  // Every package's tests run at once, so a project's first test pays the
  // Worker's cold start against Vitest's 5 s default (FU-500).
  return { plugins: [cloudflareTest({ wrangler, miniflare: { bindings } })], test: { name, include, testTimeout: 20_000, setupFiles: ["./test/storage/setup.ts"] } };
}

export default defineConfig({
  test: {
    fileParallelism: false,
    maxWorkers: 1,
    projects: [
      workers("staging", "staging", ["test/*.test.ts", "test/storage/*.test.ts", "test/oauth/*.test.ts"]),
      workers("local", "local", ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      { test: { name: "node", include: ["test/node/*.test.ts", "test/storage/node/*.test.ts", "test/pages/*.test.ts", "test/domain/*.test.ts", "test/grants_view/*.test.ts"], pool: "forks", testTimeout: 180_000, hookTimeout: 180_000 } },
    ],
  },
});
