// The takeover test's Playwright config (FER-0019, D-441): full Chromium,
// because the headless shell sends no error reports, and a real Fermata,
// which needs its WASM built. So it is run by hand, not by the a11y step:
//   pnpm run takeover
// TAKEOVER_CHROMIUM names a full Chromium when Playwright's own isn't installed.
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const executablePath = process.env["TAKEOVER_CHROMIUM"];

export default defineConfig({
  testDir: "test/takeover",
  testMatch: "**/*.takeover.ts",
  outputDir: fileURLToPath(new URL("../../../target/takeover", import.meta.url)),
  reporter: "list",
  workers: 1,
  forbidOnly: true,
  retries: 0,
  timeout: 120_000,
  use: { headless: true, browserName: "chromium", ...(executablePath === undefined ? { channel: "chromium" } : { launchOptions: { executablePath } }) },
});
