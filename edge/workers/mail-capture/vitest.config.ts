// The Worker under each environment its wrangler.jsonc names (INFRA-0007).
// Every project gets the synthetic capture address (the deploy fills the
// real one from staging's state with the infra slice). The pure domain
// tests run in the local project; the store and email() tests in staging,
// against the real local Durable Object.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { CAPTURE_ADDRESS } from "./test/fixtures/mail.ts";

function workers(name: string, environment: "staging" | "production" | undefined, include: string[]) {
  const wrangler = environment === undefined ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  const miniflare = { bindings: { MAIL_CAPTURE_ADDRESS: CAPTURE_ADDRESS } };
  return { plugins: [cloudflareTest({ wrangler, miniflare })], test: { name, include, testTimeout: 20_000 } };
}

export default defineConfig({
  test: {
    projects: [
      workers("local", undefined, ["test/*.test.ts", "test/domain/*.test.ts"]),
      workers("staging", "staging", ["test/*.test.ts", "test/store/*.test.ts"]),
      workers("production", "production", ["test/*.test.ts"]),
    ],
  },
});
