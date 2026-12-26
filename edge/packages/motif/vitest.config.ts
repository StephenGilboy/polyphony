// The package runs inside the Workers runtime, as a Motif does: a sample
// Motif called over real service bindings, with the testkit's keys.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { defineConfig } from "vitest/config";

const bindings = {
  POLYPHONY_ENVIRONMENT: "staging",
  CADENCE_ISSUER: TEST_ISSUER,
  CADENCE_VERIFYING_KEYS: JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] }),
};

const workers = {
  plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" }, miniflare: { bindings } })],
  test: { name: "workers", include: ["test/*.test.ts"], testTimeout: 20_000 },
};

export default defineConfig({ test: { projects: [workers] } });
