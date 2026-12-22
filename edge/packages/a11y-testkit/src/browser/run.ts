// The browser checks (D-121 layer 2), each returning named findings:
// axe over the mode matrix, the registry, the keyboard walk with its focus
// measures and target sizes, reflow, text spacing and 200% text, and motion.
// checkSite runs them all for one site and engine (the self-test);
// a11ySuite (index.ts) runs the same functions as separate Playwright tests.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { TESTKIT_HELP, WCAG, type Finding } from "../findings.ts";
import * as inpage from "./inpage.ts";
import { decodePng, focusFindings, measureFocus, type FocusMeasure } from "./pixels.ts";
import { ORIGIN, serveSite } from "./serve.ts";
import { checkChatCase, checkFormAudit, checkFormFlow } from "./sound.ts";
import { renderSamples, slugOf, type RenderedSample, type Site } from "./site.ts";

export type Engine = "chromium" | "firefox" | "webkit";

export function engineOf(browserName: string): Engine {
  if (browserName === "chromium" || browserName === "firefox" || browserName === "webkit") return browserName;
  throw new Error(`unknown engine ${browserName}`);
}

export interface Mode {
  readonly engine: Engine;
  readonly scheme: "light" | "dark";
  readonly width: 320 | 1280;
  readonly accent: string;
  readonly forcedColors: boolean;
  readonly reducedMotion: boolean;
  readonly contrastMore: boolean;
}

export function modeLabel(m: Mode): string {
  return [m.engine, m.scheme, String(m.width), m.accent, m.forcedColors ? "forced-colors" : "", m.reducedMotion ? "reduced-motion" : "", m.contrastMore ? "contrast-more" : ""].filter(Boolean).join(" ");
}

const plain = (engine: Engine, site: Site, over: Partial<Mode> = {}): Mode => ({
  engine,
  scheme: "light",
  width: 1280,
  accent: site.accents[0] ?? "",
  forcedColors: false,
  reducedMotion: false,
  contrastMore: false,
  ...over,
});

/** Screenshot names for the modes acceptance 14 lists (Chromium, default accent). */
export type ShotName = "light" | "dark" | "320" | "forced-colors" | "text-200" | "contrast-more";

export interface AxeMode {
  readonly mode: Mode;
  readonly shot?: ShotName;
}

/**
 * axe's matrix: light and dark, 320 and 1280, every accent (Chromium only;
 * Firefox and WebKit at the default accent), then forced colours and reduced
 * motion, and in Chromium prefers-contrast: more (D-124).
 */
export function axeModes(site: Site, engine: Engine): AxeMode[] {
  const accents = engine === "chromium" ? site.accents : site.accents.slice(0, 1);
  const out: AxeMode[] = [];
  for (const accent of accents) {
    for (const scheme of ["light", "dark"] as const) {
      for (const width of [320, 1280] as const) {
        const isDefault = accent === site.accents[0];
        const shot: ShotName | undefined = !isDefault ? undefined : width === 320 ? (scheme === "light" ? "320" : undefined) : scheme;
        out.push({ mode: plain(engine, site, { accent, scheme, width }), ...(shot ? { shot } : {}) });
      }
    }
  }
  out.push({ mode: plain(engine, site, { forcedColors: true }), shot: "forced-colors" });
  out.push({ mode: plain(engine, site, { reducedMotion: true }) });
  if (engine === "chromium") out.push({ mode: plain(engine, site, { contrastMore: true }), shot: "contrast-more" });
  return out;
}

export interface Opened {
  readonly context: BrowserContext;
  readonly page: Page;
}

export async function openSample(browser: Browser, site: Site, sample: RenderedSample, mode: Mode, record: (f: Finding) => void): Promise<Opened> {
  const context = await browser.newContext({
    viewport: { width: mode.width, height: 800 },
    deviceScaleFactor: 1,
    colorScheme: mode.scheme,
    forcedColors: mode.forcedColors ? "active" : "none",
    reducedMotion: mode.reducedMotion ? "reduce" : "no-preference",
    contrast: mode.contrastMore ? "more" : "no-preference",
    serviceWorkers: "block",
    storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: site.accentStorageKey, value: mode.accent }] }] },
  });
  try {
    await serveSite(context, site, { path: sample.path, html: sample.html }, modeLabel(mode), record);
    const page = await context.newPage();
    await page.goto(ORIGIN + sample.path, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const accent = await page.evaluate(() => document.documentElement.dataset["accent"] ?? null);
    if (accent !== mode.accent) {
      record({ check: "registry", page: sample.path, mode: modeLabel(mode), rule: "accent-not-applied", selector: site.accentStorageKey, help: TESTKIT_HELP, message: `the page shows accent ${String(accent)}, the visitor chose ${mode.accent}` });
    }
    return { context, page };
  } catch (e) {
    await context.close();
    throw e;
  }
}

// ------------------------------------------------------------------- axe

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export interface AxeRun {
  readonly page: string;
  readonly sample: number;
  readonly mode: string;
  readonly violations: unknown[];
  readonly incomplete: unknown[];
}

interface Out {
  readonly outDir?: string;
}

function shotPath(outDir: string, sample: RenderedSample, name: ShotName): string {
  const dir = join(outDir, "screenshots");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${slugOf(sample.path)}.${sample.index}.${name}.png`);
}

export async function checkAxe(browser: Browser, site: Site, sample: RenderedSample, engine: Engine, out: Out = {}): Promise<{ findings: Finding[]; runs: AxeRun[] }> {
  const findings: Finding[] = [];
  const runs: AxeRun[] = [];
  const tags = sample.entry.kind === "page" ? [...TAGS, "best-practice"] : TAGS;
  for (const { mode, shot } of axeModes(site, engine)) {
    const label = modeLabel(mode);
    const { context, page } = await openSample(browser, site, sample, mode, (f) => findings.push(f));
    try {
      const results = await new AxeBuilder({ page }).withTags(tags).analyze();
      // No option may switch a rule off (D-121): axe must report that it ran
      // with exactly these tags and nothing else.
      const tool = results.toolOptions as Record<string, unknown>;
      const extra = Object.keys(tool).filter((k) => !["runOnly", "reporter"].includes(k));
      if (extra.length > 0) throw new Error(`axe ran with options the testkit does not set: ${extra.join(", ")}`);
      for (const v of results.violations) {
        for (const node of v.nodes) {
          findings.push({ check: "axe", page: sample.path, mode: label, rule: v.id, selector: node.target.map(String).join(" "), help: v.helpUrl, message: v.help });
        }
      }
      runs.push({ page: sample.path, sample: sample.index, mode: label, violations: results.violations, incomplete: results.incomplete });
      if (shot && out.outDir && engine === "chromium") await page.screenshot({ path: shotPath(out.outDir, sample, shot), fullPage: true, caret: "initial" });
    } finally {
      await context.close();
    }
  }
  return { findings, runs };
}

// -------------------------------------------------------------- registry

/** Titles unique and naming the page, lang everywhere, routes equal to the registry, links resolving. */
export async function checkRegistry(browser: Browser, site: Site, engine: Engine): Promise<Finding[]> {
  const findings: Finding[] = [];
  const registered = new Set(site.registry.map((e) => e.path));
  const titles = new Map<string, string[]>();
  const mode = plain(engine, site);
  const label = modeLabel(mode);
  const f = (page: string, rule: string, selector: string, help: string, message: string) => findings.push({ check: "registry", page, mode: label, rule, selector, help, message });
  for (const route of site.htmlRoutes) if (!registered.has(route)) f("", "unregistered-page", route, TESTKIT_HELP, `${route} is served as HTML but is not in the registry`);
  for (const path of registered) if (!site.htmlRoutes.includes(path)) f(path, "unrouted-entry", path, TESTKIT_HELP, `${path} is in the registry but not in the Worker's HTML routes`);
  for (const sample of renderSamples(site)) {
    const { context, page } = await openSample(browser, site, sample, mode, (x) => findings.push(x));
    try {
      const facts = await page.evaluate(inpage.pageFacts);
      if (!facts.lang) f(sample.path, "missing-lang", "html", WCAG.languageOfPage, "the document declares no lang");
      if (sample.entry.kind === "page") {
        titles.set(facts.title, [...(titles.get(facts.title) ?? []), `${sample.path}#${sample.index}`]);
        if (!facts.h1 || !facts.title.includes(facts.h1)) f(sample.path, "title-names-page", "title", WCAG.pageTitled, `the title "${facts.title}" does not contain the h1 "${facts.h1}"`);
      }
      for (const href of facts.links) {
        const url = new URL(href);
        if (url.origin !== ORIGIN || url.pathname.startsWith("/assets/") || registered.has(url.pathname)) continue;
        f(sample.path, "unregistered-page", url.pathname, TESTKIT_HELP, `links to ${url.pathname}, which is not in the registry`);
      }
    } finally {
      await context.close();
    }
  }
  for (const [title, where] of titles) if (where.length > 1) f(where.join(", "), "duplicate-title", "title", WCAG.pageTitled, `"${title}" is the title of ${where.length} pages`);
  return findings;
}

// ----------------------------------------------------- the keyboard walk

/** The modes the walk runs in: 1280 and 320, light and dark, default accent, then forced colours (visibility only). */
export function walkModes(site: Site, engine: Engine): { mode: Mode; visibilityOnly: boolean }[] {
  const out: { mode: Mode; visibilityOnly: boolean }[] = [];
  for (const width of [1280, 320] as const) {
    for (const scheme of ["light", "dark"] as const) out.push({ mode: plain(engine, site, { width, scheme, reducedMotion: true }), visibilityOnly: false });
  }
  out.push({ mode: plain(engine, site, { forcedColors: true, reducedMotion: true }), visibilityOnly: true });
  return out;
}

/**
 * WebKit on macOS follows the platform default (Safari's too): Tab skips
 * links, and Option+Tab moves through every focusable element. Elsewhere,
 * Tab already does. The walk wants every stop, so on a Mac it adds Alt.
 */
function walkKey(page: Page, key: "Tab" | "Shift+Tab"): string {
  const onMacWebKit = process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit";
  return onMacWebKit ? `Alt+${key}` : key;
}

async function press(page: Page, key: "Tab" | "Shift+Tab"): Promise<number> {
  await page.keyboard.press(walkKey(page, key));
  await page.evaluate(inpage.afterKeyPress);
  return page.evaluate(inpage.activeStop);
}

const PAD = 8;

async function clipAround(page: Page, g: inpage.StopGeometry): Promise<{ clip: { x: number; y: number; width: number; height: number }; box: { x: number; y: number; width: number; height: number } } | null> {
  const x = Math.max(0, Math.floor(g.x - PAD));
  const y = Math.max(0, Math.floor(g.y - PAD));
  const right = Math.min(g.viewportWidth, Math.ceil(g.x + g.width + PAD));
  const bottom = Math.min(g.viewportHeight, Math.ceil(g.y + g.height + PAD));
  if (right - x < 2 || bottom - y < 2) return null;
  void page;
  return { clip: { x, y, width: right - x, height: bottom - y }, box: { x: g.x - x, y: g.y - y, width: g.width, height: g.height } };
}

async function scrollOf(page: Page): Promise<[number, number]> {
  return page.evaluate(() => [window.scrollX, window.scrollY] as [number, number]);
}

async function scrollTo(page: Page, [x, y]: [number, number]): Promise<void> {
  await page.evaluate(([sx, sy]) => window.scrollTo(sx, sy), [x, y] as const);
}

export interface StopMeasure {
  readonly measure: FocusMeasure;
  readonly afterPng: string;
}

/**
 * The focus measures at the stop just focused (index i): screenshot it
 * focused, step back with Shift+Tab, put the scroll back, screenshot it
 * unfocused, then Tab to it again. Null when focus can't step back (a trap).
 */
async function measureStop(page: Page, i: number, g: inpage.StopGeometry, pauseMs = 0): Promise<StopMeasure | "trapped" | null> {
  const area = await clipAround(page, g);
  if (!area) return null;
  const scroll = await scrollOf(page);
  if (pauseMs > 0) await page.waitForTimeout(pauseMs);
  const after = await page.screenshot({ clip: area.clip, caret: "initial", animations: "allow", scale: "css" });
  const back = await press(page, "Shift+Tab");
  if (back === i) return "trapped";
  await scrollTo(page, scroll);
  const before = await page.screenshot({ clip: area.clip, caret: "initial", animations: "allow", scale: "css" });
  const again = await press(page, "Tab");
  await scrollTo(page, scroll);
  if (again !== i) return "trapped";
  return { measure: measureFocus(decodePng(before), decodePng(after), area.box), afterPng: after.toString("base64") };
}

async function startWalk(page: Page): Promise<inpage.StopsInfo> {
  await page.evaluate(inpage.linkStylesheet, "/__a11y/caret.css");
  await page.evaluate(() => window.scrollTo(0, 0));
  return page.evaluate(inpage.collectStops);
}

export async function checkWalk(browser: Browser, site: Site, sample: RenderedSample, engine: Engine): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const { mode, visibilityOnly } of walkModes(site, engine)) {
    const label = modeLabel(mode);
    const f = (check: string, rule: string, selector: string, help: string, message: string) => findings.push({ check, page: sample.path, mode: label, rule, selector, help, message });
    const { context, page } = await openSample(browser, site, sample, mode, (x) => findings.push(x));
    try {
      const info = await startWalk(page);
      if (!visibilityOnly) {
        for (const p of info.positive) f("walk", "positive-tabindex", p, WCAG.focusOrder, "a positive tabindex reorders focus away from the DOM order");
        if (sample.entry.kind === "page" && !info.skipLinkOk) f("walk", "no-skip-link", info.names[0] ?? "(none)", WCAG.bypassBlocks, "a page's first focus stop must be a skip link to a target in main");
        // Targets Tab never reaches are measured where they stand; the stops are measured focused, below.
        for (const t of info.untabbable) {
          if (!t.ok) f("targets", "target-size", t.name, WCAG.targetSize, `the target is ${t.width.toFixed(1)}x${t.height.toFixed(1)} CSS px, needs 44x44 (D-88); Tab does not reach it`);
        }
      }
      const n = info.count;
      let previous = -1;
      let orderReported = info.positive.length > 0; // positive tabindex already explains a different order
      let trapped = false;
      for (let step = 0; step <= n + 1; step++) {
        const idx = await press(page, "Tab");
        if (step >= n) {
          if (idx === n - 1 && n > 0) {
            if (step === n + 1) {
              f("walk", "focus-trap", info.names[n - 1] ?? "", WCAG.noKeyboardTrap, "focus does not leave the page after the last stop");
              trapped = true;
            }
            continue;
          }
          break;
        }
        if (idx !== -1 && idx === previous) {
          f("walk", "focus-trap", info.names[idx] ?? "", WCAG.noKeyboardTrap, "Tab leaves focus where it is");
          trapped = true;
          break;
        }
        if (idx !== step && !orderReported) {
          f("walk", "tab-order", info.names[step] ?? "", WCAG.focusOrder, `stop ${step + 1} should be ${info.names[step] ?? "?"}, Tab reached ${idx === -1 ? "something outside the stops" : info.names[idx]}`);
          orderReported = true;
        }
        previous = idx;
        if (idx === -1) continue;
        const g = await page.evaluate(inpage.stopGeometry, idx);
        if (!g) continue;
        const where = info.names[idx] ?? "";
        if (g.covered) {
          if (!visibilityOnly) f("walk", "focus-obscured", where, WCAG.focusNotObscured, "the focused element is covered by another element");
          continue;
        }
        if (!visibilityOnly && !g.targetOk) f("targets", "target-size", where, WCAG.targetSize, `the target is ${g.targetWidth.toFixed(1)}x${g.targetHeight.toFixed(1)} CSS px, needs 44x44 (D-88)`);
        const m = await measureStop(page, idx, g);
        if (m === "trapped") {
          f("walk", "focus-trap", where, WCAG.noKeyboardTrap, "Shift+Tab or Tab does not move focus from here");
          trapped = true;
          break;
        }
        if (!m) continue;
        for (const r of focusFindings(m.measure)) {
          if (visibilityOnly && r.rule !== "focus-not-visible") continue;
          f("focus", r.rule, where, r.help, r.message);
        }
      }
      if (!trapped && !visibilityOnly && n > 1 && info.positive.length === 0) {
        // Shift+Tab walks back to the start: from a fresh load, Tab to the last stop, then back.
        await page.reload({ waitUntil: "load" });
        await startWalk(page);
        for (let k = 0; k < n; k++) await press(page, "Tab");
        for (let k = n - 2; k >= 0; k--) {
          const idx = await press(page, "Shift+Tab");
          if (idx !== k) {
            f("walk", "shift-tab-order", info.names[k] ?? "", WCAG.focusOrder, `Shift+Tab should reach ${info.names[k] ?? "?"}, reached ${idx === -1 ? "something outside the stops" : info.names[idx]}`);
            break;
          }
        }
      }
    } finally {
      await context.close();
    }
  }
  return findings;
}

/** The stops' names in the order Tab reaches them (for the engine comparison). */
export async function walkOrder(browser: Browser, site: Site, path: string, engine: Engine): Promise<string[]> {
  const sample = renderSamples(site).find((s) => s.path === path);
  if (!sample) throw new Error(`no sample for ${path}`);
  const { context, page } = await openSample(browser, site, sample, plain(engine, site, { reducedMotion: true }), () => undefined);
  try {
    const info = await startWalk(page);
    const order: string[] = [];
    for (let k = 0; k < info.count; k++) {
      const idx = await press(page, "Tab");
      order.push((info.names[idx] ?? "(outside)").replace(/^#/, ""));
    }
    return order;
  } finally {
    await context.close();
  }
}

/** One stop's focus measures, for the stability test. */
export async function focusStopMeasures(browser: Browser, site: Site, path: string, selector: string, engine: Engine, opts: { pauseMs: number }): Promise<StopMeasure> {
  const sample = renderSamples(site).find((s) => s.path === path);
  if (!sample) throw new Error(`no sample for ${path}`);
  const { context, page } = await openSample(browser, site, sample, plain(engine, site, { reducedMotion: true }), () => undefined);
  try {
    const info = await startWalk(page);
    const target = info.names.indexOf(selector);
    if (target < 0) throw new Error(`${selector} is not a focus stop`);
    for (let k = 0; k <= target; k++) await press(page, "Tab");
    const g = await page.evaluate(inpage.stopGeometry, target);
    if (!g) throw new Error("no geometry");
    const m = await measureStop(page, target, g, opts.pauseMs);
    if (!m || m === "trapped") throw new Error("could not measure");
    return m;
  } finally {
    await context.close();
  }
}

// ---------------------------------------- reflow, text spacing, motion

export async function checkLayout(browser: Browser, site: Site, sample: RenderedSample, engine: Engine, out: Out = {}): Promise<Finding[]> {
  const findings: Finding[] = [];
  const record = (x: Finding) => findings.push(x);

  const reflow = plain(engine, site, { width: 320, reducedMotion: true });
  {
    const { context, page } = await openSample(browser, site, sample, reflow, record);
    try {
      for (const p of await page.evaluate(inpage.reflowProblems)) findings.push({ check: "reflow", page: sample.path, mode: modeLabel(reflow), rule: "sideways-scroll", selector: p.selector, help: WCAG.reflow, message: p.message });
    } finally {
      await context.close();
    }
  }

  const text: { mode: Mode; css: string; name: string; help: string; shot?: ShotName }[] = [
    { mode: plain(engine, site, { width: 320, reducedMotion: true }), css: "text-spacing", name: "text spacing", help: WCAG.textSpacing },
    { mode: plain(engine, site, { width: 1280, reducedMotion: true }), css: "text-spacing", name: "text spacing", help: WCAG.textSpacing },
    { mode: plain(engine, site, { width: 1280, reducedMotion: true }), css: "text-200", name: "200% text", help: WCAG.resizeText, shot: "text-200" },
  ];
  for (const t of text) {
    const { context, page } = await openSample(browser, site, sample, t.mode, record);
    try {
      if (!(await page.evaluate(inpage.linkStylesheet, `/__a11y/${t.css}.css`))) throw new Error(`the ${t.css} override did not load`);
      for (const p of await page.evaluate(inpage.textProblems)) {
        findings.push({ check: "text", page: sample.path, mode: `${modeLabel(t.mode)} ${t.name}`, rule: p.rule, selector: p.selector, help: t.help, message: p.message });
      }
      if (t.shot && out.outDir && engine === "chromium") await page.screenshot({ path: shotPath(out.outDir, sample, t.shot), fullPage: true, caret: "initial" });
    } finally {
      await context.close();
    }
  }

  const motion = plain(engine, site, { reducedMotion: true });
  {
    const { context, page } = await openSample(browser, site, sample, motion, record);
    try {
      const seen = new Set<string>();
      for (const p of await page.evaluate(inpage.motionProblems)) {
        const key = `${p.rule} ${p.selector}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ check: "motion", page: sample.path, mode: modeLabel(motion), rule: p.rule, selector: p.selector, help: WCAG.animation, message: `a ${p.rule} runs under prefers-reduced-motion: reduce` });
      }
    } finally {
      await context.close();
    }
  }
  return findings;
}

// ------------------------------------------------------------ everything

export interface SiteResult {
  readonly findings: Finding[];
  readonly runs: AxeRun[];
}

/** Every check on every sample of a site in one engine. */
/** The browser checks besides the registry, which always runs (it is cheap and catches outside requests). */
export type CheckFamily = "axe" | "walk" | "layout" | "form" | "chat";

/** Which family a finding's check belongs to; registry and network findings belong to none. */
export function familyOf(check: string): CheckFamily | null {
  if (check === "axe") return "axe";
  if (check === "walk" || check === "focus" || check === "targets") return "walk";
  if (check === "reflow" || check === "text" || check === "motion") return "layout";
  if (check === "form") return "form";
  if (check === "chat") return "chat";
  return null;
}

/**
 * Every check on every sample of a site, in one engine. `only` limits the
 * browser checks to some families (the registry always runs): a defect
 * fixture proves its own check without paying for the whole mode matrix,
 * while the clean fixture still runs everything.
 */
export async function checkSite(browser: Browser, site: Site, engine: Engine, out: Out = {}, only?: ReadonlySet<CheckFamily>): Promise<SiteResult> {
  const wants = (f: CheckFamily) => !only || only.has(f);
  const findings: Finding[] = [...(await checkRegistry(browser, site, engine))];
  const runs: AxeRun[] = [];
  for (const sample of renderSamples(site)) {
    if (wants("axe")) {
      const axe = await checkAxe(browser, site, sample, engine, out);
      findings.push(...axe.findings);
      runs.push(...axe.runs);
    }
    if (wants("walk")) findings.push(...(await checkWalk(browser, site, sample, engine)));
    if (wants("layout")) findings.push(...(await checkLayout(browser, site, sample, engine, out)));
    if (wants("form")) findings.push(...(await checkFormAudit(browser, site, sample, engine)));
  }
  if (wants("form")) for (const form of site.forms) findings.push(...(await checkFormFlow(browser, site, form, engine)));
  if (wants("chat")) for (const chat of site.chats) findings.push(...(await checkChatCase(browser, site, chat, engine)).findings);
  if (out.outDir) writeAxeReport(join(out.outDir, "axe-report.json"), engine, runs);
  return { findings, runs };
}

export function writeAxeReport(file: string, engine: Engine, runs: readonly AxeRun[]): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ engine, runs }, null, 1)}\n`);
}
