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
import { readerFromEnv, srOutDir } from "./sr-paths.ts";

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

/**
 * The screen-reader run (ACC-0003): the testkit's *.sr.ts files, one worker,
 * headed, no retries (a page failure is never retried; a reader that won't
 * start is retried once inside the run), the project for READER's reader:
 * VoiceOver with Playwright's WebKit from the verified trees, NVDA with the
 * image's Chrome. Results, run.json and transcripts land under
 * target/a11y/screen-readers/<reader>/, the uploaded folder; Playwright's own
 * output (a failed test's error context) goes to target/a11y/<package>/
 * screen-readers-test-results/<reader>/, outside it, as it is not scanned for
 * credential shapes.
 */
export function screenReaderConfig(): PlaywrightTestConfig {
  const reader = readerFromEnv();
  process.env["PLAYWRIGHT_BROWSERS_PATH"] = browsersPath();
  process.env["PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD"] = "1";
  const out = srOutDir(reader);
  return defineConfig({
    testDir: "test",
    testMatch: "**/*.sr.ts",
    outputDir: join(a11yOutDir(), "screen-readers-test-results", reader),
    reporter: [["list"], [fileURLToPath(new URL("./sr-reporter.ts", import.meta.url)), { reader, out }]],
    fullyParallel: false,
    workers: 1,
    forbidOnly: true,
    retries: 0,
    timeout: 15 * 60_000,
    use: { headless: false },
    projects: [reader === "voiceover" ? { name: "voiceover", use: { browserName: "webkit" } } : { name: "nvda", use: { browserName: "chromium", channel: "chrome" } }],
  });
}
