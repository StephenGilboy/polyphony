import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The package's behaviour inside the Workers runtime (workerd, the same WASM
// loading a deployed Worker has). There is no Node entry: only the Antiphon
// Worker loads this package (ANT-0002).
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" } })],
  test: { include: ["test/*.test.ts"] },
});
