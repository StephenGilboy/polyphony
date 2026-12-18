// Overture's tests (OVT-0001). Three Workers projects run the same Worker
// under each environment its wrangler.jsonc names: local with the neutral
// sample site config written there, staging and production with their own
// sample config bound as the deploy would fill it (test/fixtures/site.ts;
// nothing of anyone's real site in the repo, D-104). A Node project runs the
// pure domain tests (renderers, escaping, negotiation, routing, headers,
// contrast, markup), the browser scripts in node:vm, the asset manifest's
// freshness and the production bundle check, which spawns wrangler. The
// chat's Workers tests (OVT-0005) run in the local project, which the pool
// wires for the chat (ChatGuard, the per-IP limit, CHAT) with Cloudflare's
// Turnstile test pair and a made-up session key (test/fixtures/chat.ts);
// siteverify is a fake passed to the handler.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { chatBindings, chatMiniflare } from "./test/fixtures/chat.ts";
import { type Env, overtureBindings } from "./test/fixtures/site.ts";

function workers(name: string, environment: Env, include: string[]) {
  const wrangler = environment === "local" ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  // The chat (OVT-0005) is wired in no wrangler.jsonc level until OVT-0007, so its Workers tests run in the local project with the pool's own wiring.
  const miniflare = environment === "local" ? { ...chatMiniflare(), bindings: { ...overtureBindings(environment), ...chatBindings() } } : { bindings: overtureBindings(environment) };
  return { plugins: [cloudflareTest({ wrangler, miniflare })], test: { name, include } };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", "local", ["test/env/local.test.ts", "test/chat/*.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      { test: { name: "node", include: ["test/domain/*.test.ts", "test/node/*.test.ts"], pool: "forks", testTimeout: 180_000 } },
    ],
  },
});
