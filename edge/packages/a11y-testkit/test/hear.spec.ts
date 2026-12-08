// ACC-0003 (acceptance 5): the virtual screen reader is held to the same
// expectations as VoiceOver and NVDA. Each reader defect fixture gives, on
// the virtual reader, exactly the findings stated for it. The clean fixture's
// three walks run inside the suite's walk test (clean.spec.ts, Chromium).
import { expect, test } from "@playwright/test";
import { engineOf } from "../src/browser/run.ts";
import { hearDefect } from "../src/browser/hear.ts";
import { defectMismatches } from "../src/speech.ts";
import { describeFindings } from "../src/findings.ts";
import { readerDefects } from "../fixtures/site.ts";

test.describe("each reader defect fixture, on the virtual reader", () => {
  for (const fx of readerDefects) {
    const must = fx.must.virtual;
    test(`given the "${fx.name}" fixture, when the virtual reader hears its ${fx.scenario}, then it finds ${must.length ? must.join("; ") : "nothing"}${fx.may.length ? ` (and may find ${fx.may.join(", ")})` : ""}`, async ({ browser, browserName }) => {
      const findings = await hearDefect(browser, fx, engineOf(browserName));
      expect(defectMismatches(findings, must, fx.may), describeFindings(findings)).toEqual([]);
    });
  }
});
