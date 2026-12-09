// Three Workers projects run the same Worker under each environment its
// wrangler.jsonc names, with real local KV (D-27) and synthetic
// configuration in test config only: the testkit's claim key, its other
// key as the publish key, and a made-up frame (test/fixtures/config.ts).
// Nothing here is committed in wrangler.jsonc. A Node project runs the
// production bundle and config checks, which spawn wrangler.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { defineConfig } from "vitest/config";
import { tonicBindings } from "./test/fixtures/config.ts";

const bindings = {
  CADENCE_ISSUER: TEST_ISSUER,
  CADENCE_VERIFYING_KEYS: JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] }),
  ...tonicBindings(),
};

function workers(name: string, environment: "staging" | "production" | undefined, include: string[]) {
  const wrangler = environment === undefined ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  return { plugins: [cloudflareTest({ wrangler, miniflare: { bindings } })], test: { name, include } };
}

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts"]),
      workers("local", undefined, ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 180_000 } },
    ],
  },
});
