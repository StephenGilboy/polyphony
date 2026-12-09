// TON-0003's tests, a project pair of their own so they never collide with
// the package's other tests (plan, Drift 5): the publish command's pure
// parts and its runs against real local KV (D-27) inside the Workers
// runtime, where TON-0002's ProfileStore then reads what was written; and
// Node checks that spawn the real script or read the content-source
// template. The package's `test` script runs this config after its own.
import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const here = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: here,
  test: {
    projects: [
      {
        root: here,
        plugins: [cloudflareTest({ wrangler: { configPath: `${here}wrangler.jsonc` } })],
        test: { name: "publish-workers", include: ["*.test.ts"] },
      },
      { root: here, test: { name: "publish-node", include: ["node/*.test.ts"], pool: "forks", testTimeout: 60_000 } },
    ],
  },
});
