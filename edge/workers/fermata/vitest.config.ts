// Fermata's tests (FER-0001). Three Workers projects run the same Worker
// under each environment its wrangler.jsonc names, each with its own
// synthetic pepper, Owner and lifetimes from test/fixtures/config.ts (taken
// from D-207's vectors; nothing committed in wrangler.jsonc). A Node project
// runs the production bundle and the repo's config checks, which spawn
// wrangler. Fermata's suite is small, so it runs one file at a time: the
// gate runs every package's tests at once, and Fermata shouldn't take the
// CPU the heavier suites' timed tests need.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { type Env, fermataBindings } from "./test/fixtures/config.ts";

function workers(name: string, environment: Env, include: string[]) {
  const wrangler = environment === "local" ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  return { plugins: [cloudflareTest({ wrangler, miniflare: { bindings: fermataBindings(environment) } })], test: { name, include } };
}

export default defineConfig({
  test: {
    fileParallelism: false,
    maxWorkers: 1,
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", "local", ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 180_000 } },
    ],
  },
});
