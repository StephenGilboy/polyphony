// Three Workers projects run the same Worker under each environment its
// wrangler.jsonc names, with real local D1 (D-27) and synthetic
// configuration in test config only: the testkit's claim key, a synthetic
// Library config and a made-up Owner SubjectId (test/fixtures/config.ts).
// Nothing here is committed in wrangler.jsonc. The migrations are applied by
// test/setup.ts. A fourth runs the bundled Worker once for each value of
// REPERTOIRE_PROPOSE. A Node project runs the production bundle and the repo
// checks, which spawn wrangler.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { defineConfig } from "vitest/config";
import { dryRunBundle } from "../../../development/scripts/edge/bundle.mjs";
import { repertoireTestBindings } from "./test/fixtures/config.ts";
import { SETTINGS } from "./test/setting/values.ts";

const migrations = await readD1Migrations(join(import.meta.dirname, "migrations"));

const bindings = {
  ...repertoireTestBindings,
  TEST_MIGRATIONS: migrations,
  CADENCE_ISSUER: TEST_ISSUER,
  CADENCE_VERIFYING_KEYS: JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] }),
};

function workers(name: string, environment: "staging" | "production" | undefined, include: string[]) {
  const wrangler = environment === undefined ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  return {
    plugins: [cloudflareTest({ wrangler, miniflare: { bindings } })],
    // CI runs every package's tests at once, and a project's first test also pays
    // workerd's cold start, which can pass Vitest's 5 s default (FU-500). 20 s
    // still shows a real hang.
    test: { name, include, setupFiles: ["./test/setup.ts"], testTimeout: 20_000 },
  };
}

/**
 * The Worker as wrangler bundles it, once for each value of REPERTOIRE_PROPOSE,
 * side by side: the setting is read when the Worker starts, so each value needs
 * a Worker of its own (REP-0004). As Cadence's tests run the Motifs they bind.
 */
function eachSetting(name: string, include: string[]) {
  const edge = resolve(import.meta.dirname, "..", "..");
  // A folder of its own for each run: two runs at once (shards) would delete each other's bundle.
  const all = join(edge, "..", "target", "repertoire-test");
  mkdirSync(all, { recursive: true });
  const built = mkdtempSync(join(all, "run-"));
  process.on("exit", () => rmSync(built, { recursive: true, force: true }));
  const out = join(built, "out");
  dryRunBundle(edge, import.meta.dirname, built, "staging");
  const modules = [
    { type: "ESModule" as const, path: join(out, "index.js") },
    ...readdirSync(out)
      .filter((f) => f.endsWith(".wasm"))
      .map((f) => ({ type: "CompiledWasm" as const, path: join(out, f) })),
  ];
  const { TEST_MIGRATIONS: _, ...own } = bindings;
  const copies = SETTINGS.map(({ binding, value }) => ({
    name: binding.toLowerCase().replaceAll("_", "-"),
    modulesRoot: out,
    modules,
    compatibilityDate: "2026-12-01",
    bindings: { ...own, POLYPHONY_ENVIRONMENT: "staging", ...(value === undefined ? {} : { REPERTOIRE_PROPOSE: value }) },
    // Empty: these tests reach the manifest and answers from before any read, or storage that can't answer.
    d1Databases: { DB: binding },
  }));
  const serviceBindings = Object.fromEntries(copies.map((c, i) => [SETTINGS[i]?.binding ?? "", { name: c.name, entrypoint: "RepertoireMotif" }]));
  return {
    plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc", environment: "staging" }, miniflare: { bindings, serviceBindings, workers: copies } })],
    test: { name, include, testTimeout: 20_000 },
  };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", undefined, ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      eachSetting("setting", ["test/setting/*.test.ts"]),
      // The bundle check builds with wrangler in beforeAll, so hooks get the tests' limit too (FU-500).
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 180_000, hookTimeout: 180_000 } },
    ],
  },
});
