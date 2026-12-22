// Everything runs inside the Workers runtime with real local D1, KV and
// R2: the package's own behaviour, and each component's declaration held
// against its real migrations and the deploy's own list of secrets, read
// here because a Worker has no file system.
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

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./test/wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          DEPLOY_SECRETS: JSON.parse(readFileSync(join(edge, "../development/scripts/deploy/secrets.json"), "utf8")).workers,
          // Every Worker whose Wrangler config binds a store.
          WORKERS_WITH_STORES: readdirSync(join(edge, "workers")).filter((w) => /"(d1_databases|kv_namespaces|r2_buckets|durable_objects)"/.test(readFileSync(join(edge, "workers", w, "wrangler.jsonc"), "utf8"))),
          OAUTH_KEY_PREFIXES: [...new Set([...oauth.matchAll(/OAUTH_KV\.(?:put|get|list|delete)\(\s*`([a-z-]+:)/g)].map((m) => m[1] ?? ""))],
        },
      },
    }),
  ],
  test: { name: "workers", include: ["test/*.test.ts"] },
});
