// The Worker under each environment its wrangler.jsonc names (INFRA-0007).
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

function workers(name: string, environment: "staging" | "production" | undefined) {
  const wrangler = environment === undefined ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  return { plugins: [cloudflareTest({ wrangler })], test: { name, include: ["test/*.test.ts"], testTimeout: 20_000 } };
}

export default defineConfig({
  test: { projects: [workers("local", undefined), workers("staging", "staging"), workers("production", "production")] },
});
