import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Two projects: the package's behaviour inside the Workers runtime (workerd,
// the same Web Crypto and WASM loading a deployed Worker has), and the
// bundle checks, which run wrangler's production build from Node.
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" } })],
        // CI runs every package's tests at once, so the heaviest security test
        // (about 2 s locally, walking everything the package returns) took 4.5
        // to 5.3 s there against Vitest's 5 s default (FU-454). 20 s still shows
        // a real hang.
        test: { name: "workers", include: ["test/*.test.ts"], testTimeout: 20_000 },
      },
      {
        test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 120_000 },
      },
    ],
  },
});
