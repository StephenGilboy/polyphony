import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The package's behaviour inside the Workers runtime (workerd, the same WASM
// loading a deployed Worker has). There is no Node entry: only the
// Repertoire Worker loads this package (REP-0002). PR 5 adds the Node
// project for wrangler's production bundles.
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" } })],
        test: { name: "workers", include: ["test/*.test.ts"] },
      },
    ],
  },
});
