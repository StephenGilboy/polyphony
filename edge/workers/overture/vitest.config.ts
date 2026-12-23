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
// (OVT-0010), run in the local project; siteverify, PublicChat (a stand-in
// Worker behind its binding for page reads, else an object) and Workers
// AI are fakes the tests pass. remoteBindings is off, so staging's and
// production's ai binding never reaches Cloudflare from a test (D-13, D-387).
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { CADENCE_FAULTS, CADENCE_STAND_IN } from "./test/fixtures/cadence.ts";
import { chatBindings } from "./test/fixtures/chat.ts";
import { type Env, overtureBindings } from "./test/fixtures/site.ts";

function workers(name: string, environment: Env, include: string[]) {
  const wrangler = environment === "local" ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  // Local's PUBLIC_CHAT binding reaches a stand-in for Cadence, so the page read crosses a real one (OVT-0010).
  const miniflare = { bindings: { ...overtureBindings(environment), ...chatBindings(environment) }, ...(environment === "local" ? { workers: [CADENCE_STAND_IN], serviceBindings: CADENCE_FAULTS } : {}) };
  return {
    plugins: [cloudflareTest({ wrangler, miniflare, remoteBindings: false })],
    // CI runs every package's tests at once, and a project's first test also pays
    // workerd's cold start, which can pass Vitest's 5 s default (FU-500). 20 s
    // still shows a real hang.
    test: { name, include, testTimeout: 20_000 },
  };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", "local", ["test/env/local.test.ts", "test/chat/*.test.ts", "test/compose/*.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      // The bundle check builds with wrangler in beforeAll, so hooks get the tests' limit too (FU-500).
      { test: { name: "node", include: ["test/domain/*.test.ts", "test/node/*.test.ts"], pool: "forks", testTimeout: 180_000, hookTimeout: 180_000 } },
    ],
  },
});
