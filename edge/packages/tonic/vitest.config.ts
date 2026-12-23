// Two projects: the domain's behaviour inside the Workers runtime (workerd,
// where TON-0002's Worker will run it, and where Counterpoint's WASM loads),
// and the Node checks that read files: the committed JSON Schema, the shared
// email and phone vectors and fugue-core's D-121 tables. This is a domain-only
// package: nothing is deployed from here; TON-0002's Worker imports it.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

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
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks" } },
    ],
  },
});
