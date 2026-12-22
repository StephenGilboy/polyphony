// The testkit proves itself on fixture pages (ACC-0001 acceptance 12, and
// security 2's "outside request"): the clean fixture yields no finding from
// any check in any engine, and each defect fixture, run through the registry
// and the checks its defect belongs to (D-127), yields exactly its named
// findings and nothing else from those checks.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as inpage from "../src/browser/inpage.ts";
import { checkSite, engineOf, familyOf, focusStopMeasures, openSample, walkOrder, type CheckFamily } from "../src/browser/run.ts";
import { renderSamples } from "../src/browser/site.ts";
import { describeFindings, findingKey } from "../src/findings.ts";
import { cleanSite, defectSites, fieldSite, hiddenTextSite, lateScrollSite } from "../fixtures/site.ts";

const distinct = (names: readonly string[]) => [...new Set(names)].sort();

test.describe("the clean fixture", () => {
  test("given a finding's check, then it maps to the family that produces it, and registry and network to none", () => {
    expect(["axe", "walk", "focus", "targets", "reflow", "text", "motion", "form", "chat", "registry", "network"].map(familyOf)).toEqual(["axe", "walk", "walk", "walk", "layout", "layout", "layout", "form", "chat", null, null]);
  });

  test("given the clean fixture site, when every check runs, then nothing is found", async ({ browser, browserName }) => {
    const out = mkdtempSync(join(tmpdir(), "a11y-self-"));
    try {
      const result = await checkSite(browser, cleanSite, engineOf(browserName), { outDir: out });
      expect(result.findings, describeFindings(result.findings)).toEqual([]);
      // Acceptance 14: the axe report (violations and incomplete) and, in
      // Chromium, the screenshots of every entry in every listed mode.
      const report = JSON.parse(readFileSync(join(out, "axe-report.json"), "utf8")) as { runs: { violations: unknown[]; incomplete: unknown[] }[] };
      expect(report.runs.length).toBeGreaterThan(0);
      expect(report.runs.every((r) => Array.isArray(r.violations) && Array.isArray(r.incomplete))).toBe(true);
      if (browserName === "chromium") {
        const shots = readdirSync(join(out, "screenshots"));
        for (const entry of cleanSite.registry) {
          const slug = entry.path === "/" ? "index" : entry.path.replace(/^\//, "").replace(/\//g, "-");
          for (const mode of ["light", "dark", "320", "forced-colors", "text-200", "contrast-more"]) {
            expect(shots, `${slug} ${mode}`).toContain(`${slug}.0.${mode}.png`);
          }
        }
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  test("given the clean fixture, then the keyboard walk visits the stops in DOM order in this engine", async ({ browser, browserName }) => {
    const order = await walkOrder(browser, cleanSite, "/", engineOf(browserName));
    expect(order).toEqual(["skip", "nav-home", "inline", "press", "name", "code"]);
  });

  test("given forced-colors active and prefers-reduced-motion reduce, then this engine applies both media", async ({ browser }) => {
    const ctx = await browser.newContext({ forcedColors: "active", reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const media = await page.evaluate(() => [matchMedia("(forced-colors: active)").matches, matchMedia("(prefers-reduced-motion: reduce)").matches]);
    await ctx.close();
    expect(media).toEqual([true, true]);
  });
});

test.describe("each defect fixture", () => {
  for (const fx of defectSites) {
    test(`given the "${fx.name}" fixture, when the registry and its own checks run, then exactly ${fx.expect.join("; ")} is found`, async ({ browser, browserName }) => {
      // Only the checks this fixture's expected findings come from, plus the
      // registry (D-127): every check is proven on its own defect here and
      // against the clean fixture above, which runs them all.
      const families = new Set(fx.expect.map((e) => familyOf(e.slice(0, e.indexOf(":")))).filter((f): f is CheckFamily => f !== null));
      const { findings } = await checkSite(browser, fx.site, engineOf(browserName), {}, families);
      // Each finding by its page and selector, not just its name: a fixture
      // whose defect shows in two places proves both are found.
      expect(distinct(findings.map(findingKey)), describeFindings(findings)).toEqual(distinct(fx.expect));
    });
  }
});

test.describe("the focus measures are stable", () => {
  test("given the field's focus stop, then three runs give the same measures and no caret blinks into them", async ({ browser, browserName }) => {
    const engine = engineOf(browserName);
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await focusStopMeasures(browser, fieldSite, "/", "#name", engine, { pauseMs: 0 }));
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[2]).toEqual(runs[0]);
    const later = await focusStopMeasures(browser, fieldSite, "/", "#name", engine, { pauseMs: 600 });
    expect(later.afterPng).toEqual(runs[0]?.afterPng);
  });
});

test.describe("the keyboard walk measures after the focus scroll", () => {
  test("given a stop that is scrolled into view a task after Tab focuses it, when the walk runs, then nothing is found", async ({ browser, browserName }) => {
    const { findings } = await checkSite(browser, lateScrollSite, engineOf(browserName), {}, new Set<CheckFamily>(["walk"]));
    expect(findings, describeFindings(findings)).toEqual([]);
  });
});

test.describe("output", () => {
  test("given a run, then nothing is written inside the package (outputs go under target/a11y)", () => {
    expect(existsSync(new URL("../test-results", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../playwright-report", import.meta.url))).toBe(false);
  });
});

test.describe("text checks look only at text a reader can see", () => {
  test("given two visually hidden phrases side by side under text spacing and 200% text, when the text check runs, then no overlap is found", async ({ browser, browserName }) => {
    const [sample] = renderSamples(hiddenTextSite);
    if (!sample) throw new Error("the hidden text fixture has no sample");
    const mode = { engine: engineOf(browserName), scheme: "light", width: 320, accent: hiddenTextSite.accents[0] ?? "", forcedColors: false, reducedMotion: true, contrastMore: false } as const;
    const { context, page } = await openSample(browser, hiddenTextSite, sample, mode, () => undefined);
    try {
      expect(await page.evaluate(inpage.linkStylesheet, "/__a11y/text-200.css")).toBe(true);
      expect(await page.evaluate(inpage.linkStylesheet, "/__a11y/text-spacing.css")).toBe(true);
      expect(await page.evaluate(inpage.textProblems)).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe("text checks measure layout, not an animation frame", () => {
  test("given the spinning fixture parked mid-turn under 200% text, when the text check runs, then no overlap is found", async ({ browser, browserName }) => {
    const fx = defectSites.find((d) => d.name === "animation under reduced motion");
    if (!fx) throw new Error("the animation fixture is missing");
    const [sample] = renderSamples(fx.site);
    if (!sample) throw new Error("the animation fixture has no sample");
    const mode = { engine: engineOf(browserName), scheme: "light", width: 1280, accent: fx.site.accents[0] ?? "", forcedColors: false, reducedMotion: true, contrastMore: false } as const;
    const { context, page } = await openSample(browser, fx.site, sample, mode, () => undefined);
    try {
      expect(await page.evaluate(inpage.linkStylesheet, "/__a11y/text-200.css")).toBe(true);
      // An eighth of a turn: the rotated text's box is at its widest, as a
      // slow engine on a busy runner can catch it.
      await page.evaluate(() => {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 250;
        }
      });
      expect(await page.evaluate(inpage.textProblems)).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe("text checks measure the settled layout", () => {
  const openPlain = async (browser: import("@playwright/test").Browser, browserName: string) => {
    const [sample] = renderSamples(cleanSite);
    if (!sample) throw new Error("the clean fixture has no sample");
    const mode = { engine: engineOf(browserName), scheme: "light", width: 1280, accent: cleanSite.accents[0] ?? "", forcedColors: false, reducedMotion: true, contrastMore: false } as const;
    return openSample(browser, cleanSite, sample, mode, () => undefined);
  };

  test("given a paragraph whose font size transitions slowly, when the 200% override applies and the text check runs, then the paragraph is measured at its overridden size", async ({ browser, browserName }) => {
    const { context, page } = await openPlain(browser, browserName);
    try {
      const before = await page.evaluate(() => {
        const p = document.createElement("p");
        p.id = "slow";
        p.textContent = "Grows slowly.";
        p.style.fontSize = "1rem";
        p.style.transition = "font-size 60s linear";
        document.querySelector("main")?.append(p);
        return parseFloat(getComputedStyle(p).fontSize);
      });
      expect(await page.evaluate(inpage.linkStylesheet, "/__a11y/text-200.css")).toBe(true);
      await page.evaluate(inpage.textProblems);
      const after = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById("slow") as Element).fontSize));
      expect(after).toBe(before * 2);
    } finally {
      await context.close();
    }
  });

  test("given an animation driven by scrolling, when the text check runs, then it returns its findings instead of throwing", async ({ browser, browserName }) => {
    const { context, page } = await openPlain(browser, browserName);
    try {
      // Engines without scroll timelines have nothing to settle; the check must still return.
      await page.evaluate(() => {
        const ScrollTimelineCtor = (globalThis as { ScrollTimeline?: new (o: { source: Element }) => AnimationTimeline }).ScrollTimeline;
        if (!ScrollTimelineCtor) return;
        document.querySelector("h1")?.animate([{ opacity: 0.5 }, { opacity: 1 }], { timeline: new ScrollTimelineCtor({ source: document.documentElement }) });
      });
      expect(await page.evaluate(inpage.textProblems)).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
