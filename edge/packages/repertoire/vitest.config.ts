import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Two projects: the package's behaviour inside the Workers runtime (workerd,
// the same WASM loading a deployed Worker has), and wrangler's production
// bundles, built from Node. The `node` entry (REP-0007) is for the deploy's
// scripts; its tests are the deploy's (development/scripts/tests).
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" } })],
        // CI runs every package's tests at once, and a project's first test also pays
        // workerd's cold start, which can pass Vitest's 5 s default (FU-500). 20 s
        // still shows a real hang.
        test: { name: "workers", include: ["test/*.test.ts"], testTimeout: 20_000 },
      },
      {
        test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 120_000 },
      },
    ],
  },
});
