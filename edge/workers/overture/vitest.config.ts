// Overture's tests (OVT-0001). Three Workers projects run the same Worker
// under each environment its wrangler.jsonc names: local with the neutral
// sample site config written there, staging and production with their own
// sample config bound as the deploy would fill it (test/fixtures/site.ts;
// nothing of anyone's real site in the repo, D-104). A Node project runs the
// pure domain tests (renderers, escaping, negotiation, routing, headers,
// contrast, markup), the browser scripts in node:vm, the asset manifest's
// freshness and the production bundle check, which spawns wrangler.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { type Env, overtureBindings } from "./test/fixtures/site.ts";

function workers(name: string, environment: Env, include: string[]) {
  const wrangler = environment === "local" ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  return { plugins: [cloudflareTest({ wrangler, miniflare: { bindings: overtureBindings(environment) } })], test: { name, include } };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", "local", ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      { test: { name: "node", include: ["test/domain/*.test.ts", "test/node/*.test.ts"], pool: "forks", testTimeout: 180_000 } },
    ],
  },
});
