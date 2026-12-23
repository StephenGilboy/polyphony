// The package runs inside the Workers runtime with real local D1, KV and
// R2: its own behaviour, and each component's declaration held against its
// real migrations and the deploy's own list of secrets, read here because a
// Worker has no file system. A small Node project holds the recovery keys
// the bootstrap makes against age-encryption (D-437).
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const edge = join(import.meta.dirname, "../..");
const migrations = {
  fermata: await readD1Migrations(join(edge, "workers/fermata/migrations")),
  "motif-fugue": await readD1Migrations(join(edge, "workers/motif-fugue/migrations")),
  "motif-repertoire": await readD1Migrations(join(edge, "workers/motif-repertoire/migrations")),
};
const oauth = readFileSync(createRequire(join(edge, "workers/fermata/package.json")).resolve("@cloudflare/workers-oauth-provider"), "utf8");

const workers = {
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./test/wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          DEPLOY_SECRETS: JSON.parse(readFileSync(join(edge, "../development/scripts/deploy/secrets.json"), "utf8")).workers,
          // Every Worker whose Wrangler config binds a store.
          WORKERS_WITH_STORES: readdirSync(join(edge, "workers")).filter((w) => /"(d1_databases|kv_namespaces|r2_buckets|durable_objects)"/.test(readFileSync(join(edge, "workers", w, "wrangler.jsonc"), "utf8"))),
          // Every text in the OAuth library that starts like a key (`word:`), in a template or a constant.
          // Its KV calls alone don't show them: many build the key somewhere else.
          OAUTH_KEY_LIKE: [...new Set([...oauth.matchAll(/(?:`(?=[^`\s/]*\$\{)|const [\w$]+ = ")([a-z][a-z-]*:)/g)].map((m) => m[1] ?? ""))],
        },
      },
    }),
  ],
  // CI runs every package's tests at once, and a project's first test also pays
  // workerd's cold start, which can pass Vitest's 5 s default (FU-500). 20 s
  // still shows a real hang.
  test: { name: "workers", include: ["test/*.test.ts"], testTimeout: 20_000 },
};

export default defineConfig({
  test: { projects: [workers, { test: { name: "node", include: ["test/node/*.test.ts"] } }] },
});
