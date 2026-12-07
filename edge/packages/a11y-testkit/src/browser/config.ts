// The Playwright config every package with an a11y script uses (the
// testkit's own self-test included): three engines in parallel workers,
// browsers only from the tools step's verified trees, and every output under
// target/a11y/<package>/ so nothing lands in the package (or in the gate's
// scratch copies, edge_sources or the secret scan).
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { a11yOutDir, browsersPath } from "./paths.ts";

export function a11yConfig(): PlaywrightTestConfig {
  // Always the verified trees, never a cache or a path from the environment.
  process.env["PLAYWRIGHT_BROWSERS_PATH"] = browsersPath();
  process.env["PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD"] = "1";
  const out = a11yOutDir();
  return defineConfig({
    testDir: "test",
    testMatch: "**/*.spec.ts",
    outputDir: join(out, "test-results"),
    reporter: [["list"], ["json", { outputFile: join(out, "results.json") }]],
    globalSetup: fileURLToPath(new URL("./preflight.ts", import.meta.url)),
    fullyParallel: true,
    workers: Math.max(1, availableParallelism()),
    forbidOnly: true,
    retries: 0,
    timeout: 10 * 60_000,
    use: { headless: true },
    projects: [
      { name: "chromium", use: { browserName: "chromium" } },
      { name: "firefox", use: { browserName: "firefox" } },
      { name: "webkit", use: { browserName: "webkit" } },
    ],
  });
}
