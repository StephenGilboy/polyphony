// @polyphony/a11y-testkit/browser: the suite a Worker's
// test/a11y/a11y.spec.ts calls, a11ySuite(site), plus the config helper for
// its playwright.config.ts. Every check runs; none can be switched off.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { describeFindings } from "../findings.ts";
import { a11yOutDir } from "./paths.ts";
import { checkAxe, checkLayout, checkRegistry, checkWalk, engineOf, writeAxeReport } from "./run.ts";
import { checkSuiteOptions, renderSamples, slugOf, type Site } from "./site.ts";

export { a11yConfig } from "./config.ts";
export type { RegistryEntry, Site, EntryKind } from "./site.ts";

export function a11ySuite(options: Site): void {
  const site = checkSuiteOptions(options);
  const out = a11yOutDir();
  test.describe.configure({ mode: "parallel" });

  test("registry: titles unique and naming their page, lang declared, routes and links all registered", async ({ browser, browserName }) => {
    const findings = await checkRegistry(browser, site, engineOf(browserName));
    expect(findings, describeFindings(findings)).toEqual([]);
  });

  for (const sample of renderSamples(site)) {
    const name = `${sample.path} (sample ${sample.index})`;
    test(`${name}: axe in every mode`, async ({ browser, browserName }) => {
      const engine = engineOf(browserName);
      const { findings, runs } = await checkAxe(browser, site, sample, engine, { outDir: out });
      mkdirSync(out, { recursive: true });
      writeAxeReport(join(out, "axe-report", `${engine}.${slugOf(sample.path)}.${sample.index}.json`), engine, runs);
      expect(findings, describeFindings(findings)).toEqual([]);
    });
    test(`${name}: keyboard walk, focus indicator and target size`, async ({ browser, browserName }) => {
      const findings = await checkWalk(browser, site, sample, engineOf(browserName));
      expect(findings, describeFindings(findings)).toEqual([]);
    });
    test(`${name}: reflow, text spacing, 200% text and reduced motion`, async ({ browser, browserName }) => {
      const findings = await checkLayout(browser, site, sample, engineOf(browserName), { outDir: out });
      expect(findings, describeFindings(findings)).toEqual([]);
    });
  }
}
