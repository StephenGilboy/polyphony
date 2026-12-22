// Overture's tests (OVT-0001). Three Workers projects run the same Worker
// under each environment its wrangler.jsonc names: local with the neutral
// sample site config written there, staging and production with their own
// sample config bound as the deploy would fill it (test/fixtures/site.ts;
// nothing of anyone's real site in the repo, D-104). A Node project runs the
// pure domain tests (renderers, escaping, negotiation, routing, headers,
// contrast, markup), the browser scripts in node:vm, the asset manifest's
// freshness and the production bundle check, which spawns wrangler. The
// chat (OVT-0007) is wired at every level of wrangler.jsonc (ChatGuard, its
// two Rate Limiting bindings, PUBLIC_CHAT); each project binds CHAT and the
// secrets as the deploy fills that level (test/fixtures/chat.ts). The chat's
// Workers tests, and the composer's with Counterpoint's own rules
// (OVT-0010), run in the local project; siteverify, PublicChat and Workers
// AI are fakes the tests pass. remoteBindings is off, so staging's and
// production's ai binding never reaches Cloudflare from a test (D-13, D-387).
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { chatBindings } from "./test/fixtures/chat.ts";
import { type Env, overtureBindings } from "./test/fixtures/site.ts";

function workers(name: string, environment: Env, include: string[]) {
  const wrangler = environment === "local" ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  const miniflare = { bindings: { ...overtureBindings(environment), ...chatBindings(environment) } };
  return { plugins: [cloudflareTest({ wrangler, miniflare, remoteBindings: false })], test: { name, include } };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", "local", ["test/env/local.test.ts", "test/chat/*.test.ts", "test/compose/*.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      { test: { name: "node", include: ["test/domain/*.test.ts", "test/node/*.test.ts"], pool: "forks", testTimeout: 180_000 } },
    ],
  },
});
