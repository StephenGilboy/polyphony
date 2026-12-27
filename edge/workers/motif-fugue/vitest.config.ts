// Three Workers projects run the same Worker under each environment its
// wrangler.jsonc names, with real local D1 and R2 (D-27) and synthetic
// configuration in test config only: the testkit's claim key, its other
// key as the index signing key, and made-up Fugue config and secrets
// (test/fixtures/config.ts). Nothing here is committed in wrangler.jsonc.
// The migrations are applied by test/setup.ts. A Node project runs the
// production bundle and config checks, which spawn wrangler.
import { join } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { defineConfig } from "vitest/config";
import { fugueBindings } from "./test/fixtures/config.ts";

const migrations = await readD1Migrations(join(import.meta.dirname, "migrations"));

const bindings = {
  CADENCE_ISSUER: TEST_ISSUER,
  CADENCE_VERIFYING_KEYS: JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] }),
  ...fugueBindings(),
  TEST_MIGRATIONS: migrations,
};

function workers(name: string, environment: "staging" | "production" | undefined, include: string[]) {
  const wrangler = environment === undefined ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  // The deploy fills SITE_ORIGIN on staging and production; local has no site (FUG-0019).
  const site = environment === undefined ? {} : { SITE_ORIGIN: "https://example.com" };
  return {
    plugins: [cloudflareTest({ wrangler, miniflare: { bindings: { ...bindings, ...site } } })],
    // CI runs every package's tests at once, and a project's first test also pays
    // workerd's cold start, which can pass Vitest's 5 s default (FU-500). 20 s
    // still shows a real hang.
    test: { name, include, setupFiles: ["./test/setup.ts"], testTimeout: 20_000 },
  };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", undefined, ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      // The bundle check builds with wrangler in beforeAll, so hooks get the tests' limit too (FU-500).
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 180_000, hookTimeout: 180_000 } },
    ],
  },
});
