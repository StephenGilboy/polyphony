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
        test: { name: "workers", include: ["test/*.test.ts"] },
      },
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks" } },
    ],
  },
});
