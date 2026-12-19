import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Two projects: the package's behaviour inside the Workers runtime (workerd,
// the same WASM loading a deployed Worker has), and wrangler's production
// bundles, built from Node. There is no Node entry: only the
// Repertoire Worker loads this package (REP-0002).
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" } })],
        test: { name: "workers", include: ["test/*.test.ts"] },
      },
      {
        test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 120_000 },
      },
    ],
  },
});
