// What a screen reader hears on a page (ACC-0003, plan Approach 3 and 4):
// the heading, landmark and Tab walks held to the stops the page's own
// accessibility tree declares, D-123's form error flow heard in place, and
// D-122's live chat stream counted in real time. The same code drives
// VoiceOver, NVDA and the virtual reader, so a difference between them shows
// as a finding on the reader that differs.

import type { Browser, Page } from "@playwright/test";
import { ANSWER_COMPLETE, ANSWERING, normalise } from "../announcements.ts";
import type { Finding } from "../findings.ts";
import { checkFormHeard, compareStops, fold, keepFirstTry, matchesStop, type Stop, type Walk, type WalkWhere } from "../speech.ts";
import type { ReaderId } from "../speech-vocab.ts";
import { checkStream, type Heard } from "../stream.ts";
import type { TranscriptStep } from "../transcript.ts";
import * as inpage from "./inpage.ts";
import { virtualReader, type Listener, type ReaderDriver } from "./reader.ts";
import { ReaderOutside } from "./retry.ts";
import { modeLabel, openSample, type Engine, type Mode, type Opened } from "./run.ts";
import { renderSamples, type ChatCase, type FormCase, type RenderedSample, type Site } from "./site.ts";
import { recordChat } from "./sound.ts";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The one mode the readers hear: light, 1280 px, the default accent (plan Approach 4). */
export const hearMode = (engine: Engine, site: Site): Mode => ({ engine, scheme: "light", width: 1280, accent: site.accents[0] ?? "", forcedColors: false, reducedMotion: false, contrastMore: false });

/** Each scenario's result, by the key's last part. */
export interface Heard3 {
  readonly findings: Finding[];
  readonly steps: TranscriptStep[];
}

/** A fixture that proves the checks bite on real speech (plan Approach 12); the testkit's fixtures define five. */
export interface ReaderDefect {
  /** The site's name in result keys and transcript files. */
  readonly name: string;
  readonly site: Site;
  readonly scenario: "chat" | "form" | "walks";
  /** Stops written by hand, deliberately not the page's (/expect-mismatch only). */
  readonly stops?: { readonly headings: readonly Stop[]; readonly landmarks: readonly Stop[] };
  /** Per reader, each finding it must give: a findingKey, or a finding name where the selector varies. */
  readonly must: Readonly<Record<ReaderId, readonly string[]>>;
  /** Finding names a reader may also give, and nothing else. */
  readonly may: readonly string[];
}

// ------------------------------------------------- stops from the tree

const LANDMARKS = new Set(["banner", "complementary", "contentinfo", "form", "main", "navigation", "region", "search"]);
const LINE = /^\s*- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?(?: \[([^\]]*)\])*/;

/** The role, name and level of each line of a Playwright ARIA snapshot, in order. */
export function ariaLines(yaml: string): Stop[] {
  const out: Stop[] = [];
  for (const line of yaml.split("\n")) {
    const m = LINE.exec(line);
    if (!m) continue;
    const role = m[1] ?? "";
    let name = "";
    try {
      name = m[2] !== undefined ? (JSON.parse(`"${m[2]}"`) as string) : "";
    } catch {
      name = m[2] ?? "";
    }
    const level = /\[level=(\d)\]/.exec(line);
    out.push(level ? { role, name, level: Number(level[1]) } : { role, name });
  }
  return out;
}

/** The headings and landmarks the page's accessibility tree declares, in document order. */
export async function treeStops(page: Page): Promise<{ headings: Stop[]; landmarks: Stop[] }> {
  const lines = ariaLines(await page.locator("body").ariaSnapshot());
  return { headings: lines.filter((l) => l.role === "heading"), landmarks: lines.filter((l) => LANDMARKS.has(l.role)) };
}

/** The Tab stops (ACC-0001's walk list), each with its role and name from the tree. */
export async function tabStops(page: Page): Promise<Stop[]> {
  const info = await page.evaluate(inpage.collectStops);
  const out: Stop[] = [];
  for (const selector of info.names) {
    const first = ariaLines(await page.locator(selector).first().ariaSnapshot())[0];
    out.push(first ? { role: first.role, name: first.name } : { role: "", name: "" });
  }
  return out;
}

// --------------------------------------------------------------- walks

const WALK_TITLE: Readonly<Record<Walk, string>> = { headings: "heading walk", landmarks: "landmark walk", tab: "Tab walk" };

/** Where focus is: on stop i, "page" (elsewhere in the page), or "left" (the browser's own controls, or back on the body). */
async function focusAt(page: Page): Promise<number | "page" | "left"> {
  const where = await page
    .evaluate(() => {
      if (!document.hasFocus() || !document.activeElement || document.activeElement === document.body) return "left";
      return "page";
    })
    .catch(() => "left" as const);
  if (where === "left") return "left";
  const i = await page.evaluate(inpage.activeStop).catch(() => -1);
  return i >= 0 ? i : "page";
}

/** Puts focus just before the stop `selector` (on the stop before it, or at the top), so one Tab reaches it. */
function focusBefore(selector: string): boolean {
  const stops = (window as unknown as { __a11yStops?: HTMLElement[] }).__a11yStops ?? [];
  const target = document.querySelector(selector);
  const i = stops.findIndex((s) => s === target);
  if (i < 0) return false;
  const before = stops[i - 1];
  if (before) before.focus({ preventScroll: true });
  else {
    document.body.setAttribute("tabindex", "-1");
    document.body.focus({ preventScroll: true });
  }
  window.getSelection()?.removeAllRanges();
  return true;
}

/** A pause after a reload, before the reader is brought to the content (the trial run's reloads needed one). */
const AFTER_RELOAD_MS = 1_000;

/**
 * One walk from the top of the page: reload, bring the reader to the
 * content, then step until the reader says the walk has ended, focus leaves
 * the page or comes back to the first stop (Tab), or expected + 2 steps.
 */
async function runWalk(driver: ReaderDriver, page: Page, walk: Walk, expected: readonly Stop[], toContent: (page: Page) => Promise<string>): Promise<{ arrival: string; heard: string[]; early: boolean }> {
  await page.reload({ waitUntil: "load" });
  await delay(AFTER_RELOAD_MS);
  const arrival = await toContent(page);
  if (walk === "tab") await page.evaluate(inpage.collectStops);
  const heard: string[] = [];
  const isEnd = (p: string) => driver.vocab.end.some((re) => re.test(fold(p)));
  // Fewer stops heard than there are: the reader ended the walk early.
  const short = () => heard.filter((p) => !isEnd(p)).length < expected.length;
  // Whether the reader ended the walk (said so, or stopped moving) before taking as many steps as there are stops.
  let early = false;
  // VoiceOver on the hosted Mac now and then says "Landmark not found" or
  // "Last landmark" with stops still ahead (this branch's sixth run). The
  // first such end, with stops unheard, gets one more press of the same key;
  // the end phrase stays in the transcript and is not a stop.
  let endRetried = false;
  for (let i = 0; i < expected.length + 2 + (endRetried ? 1 : 0); i++) {
    let p = await driver.step(page, walk);
    // The same phrase as the step before: the reader didn't move (VoiceOver
    // now and then). One more try before taking it as the walk's end.
    if (walk !== "tab" && p !== "" && p === heard.at(-1)) {
      await delay(500);
      p = await driver.step(page, walk);
      if (p === heard.at(-1)) {
        early = short();
        break;
      }
    }
    if (walk === "tab") {
      const at = await focusAt(page);
      // Leaving the page (the browser's own controls) or coming round again ends the walk; that phrase is not the page's.
      if (at === "left" || (at === 0 && i > 0)) break;
    }
    // A reader that wraps round to the first stop it heard has ended the walk (the virtual reader wraps; the real ones say so).
    if (walk !== "tab" && i > 0 && p !== "" && !isEnd(p) && p === heard[0]) break;
    heard.push(p);
    if (isEnd(p)) {
      if (walk !== "tab" && !endRetried && short()) {
        endRetried = true;
        await delay(500);
        continue;
      }
      early = short();
      break;
    }
  }
  return { arrival, heard, early };
}

/** Whether the page has nothing a reader could land on before its first landmark, so a walk starts inside it. */
async function startsInFirst(page: Page, first: Stop | undefined): Promise<boolean> {
  if (!first) return false;
  const role = first.role as Parameters<Page["getByRole"]>[0];
  const el = page.getByRole(role, first.name ? { name: first.name, exact: true } : {}).first();
  if ((await el.count()) === 0) return false;
  return el.evaluate((landmark) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (landmark === n || landmark.contains(n)) return true;
      if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "" && n.parentElement?.checkVisibility()) return false;
      if (n instanceof HTMLElement && (n.matches("img, input, button, select, textarea, iframe") || n.tabIndex >= 0) && n.checkVisibility()) return false;
    }
    return false;
  });
}

const silent = (heard: readonly string[]) => heard.every((p) => p.trim() === "");

export interface WalkOptions {
  /** Stops written by hand (/expect-mismatch); otherwise read from the tree. */
  readonly stops?: { readonly headings: readonly Stop[]; readonly landmarks: readonly Stop[] };
  /** Defaults to the driver's own; the real readers pass one with the outside retry. */
  readonly toContent?: (page: Page) => Promise<string>;
}

/** The walks of one page: per walk, findings and the transcript step. */
export async function hearWalks(driver: ReaderDriver, page: Page, where: Omit<WalkWhere, "walk" | "reader">, opts: WalkOptions = {}): Promise<Map<Walk, Heard3>> {
  const toContent = opts.toContent ?? ((p: Page) => driver.toContent(p));
  const tree = opts.stops ?? (await treeStops(page));
  const walks: [Walk, readonly Stop[]][] = [
    ["headings", tree.headings],
    ["landmarks", tree.landmarks],
  ];
  if (!opts.stops) walks.push(["tab", await tabStops(page)]);
  const out = new Map<Walk, Heard3>();
  for (const [walk, expected] of walks) {
    let { arrival, heard, early } = await runWalk(driver, page, walk, expected, toContent);
    const nothing = (h: readonly string[]) => h.every((p) => p.trim() === "" || driver.vocab.end.some((re) => re.test(fold(p))));
    const retried = expected.length > 0 && nothing(heard);
    if (retried) {
      // A reader that reaches no stop at all on a page that declares some
      // was most likely not on the page: the walk runs once more. Saying
      // nothing at all twice is outside our pages; an "end" twice is a finding.
      ({ arrival, heard, early } = await runWalk(driver, page, walk, expected, toContent));
      if (silent(heard)) throw new ReaderOutside("reader:no-focus", `${driver.vocab.label} said nothing on the ${WALK_TITLE[walk]} of ${where.page}, twice`);
    }
    // Hand stops too: /expect-mismatch's first is the page's own main, with nothing before it.
    const inFirst = walk === "landmarks" && (await startsInFirst(page, expected[0]));
    const steps: TranscriptStep[] = [];
    const where3 = { ...where, reader: driver.id, walk };
    const judge = (a: string, h: readonly string[]) => compareStops(expected, h, driver.vocab, where3, walk === "tab" ? {} : { arrival: a, startsInFirst: inFirst });
    // A walk the reader still ended early with stops unheard runs once more
    // from the top. Both tries are in the transcript; the one with fewer
    // findings counts (hand stops give findings on purpose, and a second try
    // can be the worse one: this branch's sixth run), and with as many, the
    // one that reached more stops (VoiceOver's second try on /expect-mismatch
    // once began "Heading not found" and stopped at Alpha, run 48197700014).
    // Announcements are never retried (plan Risk 2): only where the reader went.
    if (!retried && early && judge(arrival, heard).length > 0) {
      const second = await runWalk(driver, page, walk, expected, toContent);
      const keepFirst = keepFirstTry(judge(arrival, heard), judge(second.arrival, second.heard));
      const dropped = keepFirst ? second : { arrival, heard };
      steps.push({ title: `${WALK_TITLE[walk]}, ${keepFirst ? "second" : "first"} try (the reader ended it early; not counted)`, phrases: [dropped.arrival, ...dropped.heard] });
      if (!keepFirst) ({ arrival, heard } = second);
    }
    // Tab moves on from where the reader's own cursor arrived: on the first
    // stop (a skip link, under VoiceOver's cursor or NVDA's after
    // Control+Home), the first Tab goes to the second. Arriving on it, then,
    // is reaching it; otherwise the arrival is not a Tab stop.
    const tabFromArrival = walk === "tab" && expected[0] !== undefined && matchesStop(heard[0] ?? "", expected[0], driver.vocab) !== "match" && matchesStop(arrival, expected[0], driver.vocab) === "match";
    const findings = compareStops(expected, heard, driver.vocab, where3, walk === "tab" ? (tabFromArrival ? { arrival } : {}) : { arrival, startsInFirst: inFirst });
    if (arrival.trim() !== "") steps.push({ title: `arrival before the ${WALK_TITLE[walk]}`, phrases: [arrival] });
    steps.push({ title: WALK_TITLE[walk], phrases: heard });
    out.set(walk, { findings, steps });
  }
  return out;
}

// ---------------------------------------------------------------- forms

/** Waits until the listener has heard nothing new for `quietMs`, or `maxMs` passed. */
async function quiet(l: Listener, quietMs: number, maxMs: number): Promise<readonly Heard[]> {
  const start = Date.now();
  let n = (await l.heard()).length;
  let since = Date.now();
  while (Date.now() - since < quietMs && Date.now() - start < maxMs) {
    await delay(100);
    const m = (await l.heard()).length;
    if (m !== n) {
      n = m;
      since = Date.now();
    }
  }
  return l.heard();
}

const QUIET_MS = 1_500;
const SETTLE_LIMIT_MS = 15_000;

/** The summary's accessible name: the focusable box that links to the first refused field (as ACC-0002's heard checks find it). */
async function summaryName(page: Page, firstId: string): Promise<string> {
  return page.evaluate((id) => {
    const link = document.querySelector(`a[href="#${id}"]`);
    const box = link?.closest("[tabindex]") ?? null;
    if (!box) return "";
    const name =
      (box.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((i) => document.getElementById(i)?.textContent ?? "")
        .join(" ")
        .trim() || (box.getAttribute("aria-label") ?? "");
    return name.replace(/\s+/g, " ").trim();
  }, firstId);
}

async function messageOf(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const ids = (el?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    return ids
      .map((i) => document.getElementById(i))
      .filter((e) => e?.hasAttribute("data-error"))
      .map((e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim())
      .join(" ");
  }, selector);
}

/** D-123 heard in place: the summary's name after submit, and each refused field's message on reaching it. */
export async function hearForm(driver: ReaderDriver, page: Page, form: FormCase, where: Omit<WalkWhere, "walk" | "reader">, toContent: (page: Page) => Promise<string> = (p) => driver.toContent(p)): Promise<Heard3> {
  await toContent(page);
  const root = page.locator(form.form);
  const fields: { selector: string; id: string }[] = [];
  for (const [name, typed] of Object.entries(form.invalid)) {
    const field = root.locator(`[name="${name}"]`).first();
    await field.fill(typed);
    const id = (await field.getAttribute("id")) ?? "";
    fields.push({ id, selector: id ? `#${id}` : `[name="${name}"]` });
  }
  const l = await driver.listen(page);
  await quiet(l, QUIET_MS, SETTLE_LIMIT_MS);
  await l.clear();
  let navigated = false;
  page.on("framenavigated", (f) => (f === page.mainFrame() ? (navigated = true) : undefined));
  await root.locator('button[type="submit"], button:not([type]), input[type="submit"]').first().click();
  await delay(500);
  if (navigated) {
    await page.waitForLoadState("load");
    if (driver.id === "virtual") {
      // The virtual reader lives in the page: start it on the answer and hear what has focus.
      await driver.toContent(page);
      await l.clear();
      await page.evaluate(() => {
        const a = document.activeElement;
        if (a instanceof HTMLElement && a !== document.body) {
          a.blur();
          a.focus();
        }
      });
    }
  }
  const afterSubmit = (await quiet(l, QUIET_MS, SETTLE_LIMIT_MS)).map((h) => h.text);
  await l.stop();
  const first = fields.find((x) => x.id);
  const summary = first ? await summaryName(page, first.id) : "";
  const heardFields: { selector: string; message: string; heard: string }[] = [];
  const steps: TranscriptStep[] = [{ title: "after submit", phrases: afterSubmit }];
  // Each refused field is reached as a person reaches it, by one Tab through the reader, so the reader's own capture hears it.
  await page.evaluate(inpage.collectStops);
  for (const x of fields) {
    const message = await messageOf(page, x.selector);
    let heard = "";
    if (await page.evaluate(focusBefore, x.selector)) {
      await delay(QUIET_MS);
      heard = await driver.step(page, "tab");
      const reached = await page.evaluate((sel) => document.activeElement === document.querySelector(sel), x.selector);
      if (!reached) heard = `${heard} (focus went elsewhere)`;
    }
    heardFields.push({ selector: x.selector, message, heard });
    steps.push({ title: `reaching ${x.selector} by Tab`, phrases: [heard] });
  }
  return { findings: checkFormHeard({ afterSubmit, summary, fields: heardFields }, { ...where, reader: driver.id }), steps };
}

// ---------------------------------------------------------------- chats

export const CHAT_LIMIT_MS = 120_000;
const AFTER_DONE_MS = 3_000;

const expectedStream = (chat: ChatCase) => [ANSWERING, ...chat.expect.tools, ...chat.expect.paragraphs, ANSWER_COMPLETE];

/** The page is done: its status reads "Answer complete" and no answer article is busy. */
function chatDone(): boolean {
  const said = [...document.querySelectorAll('[role="status"], [aria-live]')].some((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim() === "Answer complete");
  return said && !document.querySelector('article[aria-busy="true"]');
}

/** D-122 heard live: type, Enter, listen until the page is done and 3 s are quiet, or 120 s pass. */
export async function hearChat(driver: ReaderDriver, page: Page, chat: ChatCase, where: Omit<WalkWhere, "walk" | "reader">, toContent: (page: Page) => Promise<string> = (p) => driver.toContent(p)): Promise<Heard3> {
  await toContent(page);
  const input = page.locator(chat.input);
  await input.focus();
  await input.fill(chat.prompt);
  // A textarea's chat sends from its button: focus it before listening, so moving there is part of the baseline.
  if (chat.send) await page.locator(chat.send).focus();
  const l = await driver.listen(page);
  // What was said before Enter (typing, the field) is the baseline, dropped.
  await quiet(l, QUIET_MS, SETTLE_LIMIT_MS);
  await l.clear();
  const start = Date.now();
  await page.keyboard.press("Enter");
  let timedOut = true;
  while (Date.now() - start < CHAT_LIMIT_MS) {
    if (await page.evaluate(chatDone).catch(() => false)) {
      timedOut = false;
      break;
    }
    await delay(200);
  }
  const heard = await quiet(l, AFTER_DONE_MS, AFTER_DONE_MS + 30_000);
  await l.stop();
  return {
    findings: checkStream(heard, expectedStream(chat), { reader: driver.id, page: where.page, mode: where.mode }, { timedOut }),
    steps: [{ title: "chat stream after Enter", phrases: heard.map((h) => h.text) }],
  };
}

/** The virtual reader's chat, on ACC-0002's fake clock (exact and offline), counted the same way. */
export async function virtualChat(browser: Browser, site: Site, chat: ChatCase, engine: Engine): Promise<Heard3> {
  const rec = await recordChat(browser, site, chat, engine);
  const heard: Heard[] = rec.filter((a) => a.politeness !== null).map((a) => ({ at: Math.round(a.at), text: normalise(a.text) }));
  return {
    findings: checkStream(heard, expectedStream(chat), { reader: "virtual", page: chat.path, mode: modeLabel(hearMode(engine, site)) }, { timedOut: false }),
    steps: [{ title: "chat stream after Enter", phrases: heard.map((h) => h.text) }],
  };
}

// ---------------------------------------------------- opening a sample

export function sampleOf(site: Site, path: string): RenderedSample {
  const s = renderSamples(site).find((x) => x.path === path);
  if (!s) throw new Error(`no sample for ${path}`);
  return s;
}

export async function openHearing(browser: Browser, site: Site, sample: RenderedSample, engine: Engine): Promise<{ opened: Opened; where: { page: string; mode: string }; findings: Finding[] }> {
  const findings: Finding[] = [];
  const mode = hearMode(engine, site);
  const opened = await openSample(browser, site, sample, mode, (f) => findings.push(f));
  return { opened, where: { page: sample.path, mode: modeLabel(mode) }, findings };
}

// ------------------------------------------- the gate's virtual reader

/** The virtual reader's three walks on one sample: what the gate runs inside the walk test (Chromium). */
export async function checkVirtualWalks(browser: Browser, site: Site, sample: RenderedSample, engine: Engine): Promise<Finding[]> {
  const { opened, where, findings } = await openHearing(browser, site, sample, engine);
  try {
    for (const r of (await hearWalks(virtualReader(), opened.page, where)).values()) findings.push(...r.findings);
    return findings;
  } finally {
    await opened.context.close();
  }
}

/** One reader defect fixture's scenario on a driver; the virtual chat runs on the fake clock instead. */
export async function hearDefectWith(driver: ReaderDriver, browser: Browser, fx: ReaderDefect, engine: Engine, toContent?: (page: Page) => Promise<string>): Promise<Heard3> {
  const site = fx.site;
  if (fx.scenario === "chat") {
    const chat = site.chats[0];
    if (!chat) throw new Error(`${fx.name} has no chat`);
    if (driver.id === "virtual") return virtualChat(browser, site, chat, engine);
    const { opened, where, findings } = await openHearing(browser, site, sampleOf(site, chat.path), engine);
    try {
      const r = await hearChat(driver, opened.page, chat, where, toContent);
      return { findings: [...findings, ...r.findings], steps: r.steps };
    } finally {
      await opened.context.close();
    }
  }
  if (fx.scenario === "form") {
    const form = site.forms[0];
    if (!form) throw new Error(`${fx.name} has no form`);
    const { opened, where, findings } = await openHearing(browser, site, sampleOf(site, form.path), engine);
    try {
      const r = await hearForm(driver, opened.page, form, where, toContent);
      return { findings: [...findings, ...r.findings], steps: r.steps };
    } finally {
      await opened.context.close();
    }
  }
  const { opened, where, findings } = await openHearing(browser, site, sampleOf(site, "/"), engine);
  try {
    const walks = await hearWalks(driver, opened.page, where, { ...(fx.stops ? { stops: fx.stops } : {}), ...(toContent ? { toContent } : {}) });
    const steps: TranscriptStep[] = [];
    for (const r of walks.values()) {
      findings.push(...r.findings);
      steps.push(...r.steps);
    }
    return { findings, steps };
  } finally {
    await opened.context.close();
  }
}

/** A reader defect fixture on the virtual reader (the gate). */
export async function hearDefect(browser: Browser, fx: ReaderDefect, engine: Engine): Promise<Finding[]> {
  return (await hearDefectWith(virtualReader(), browser, fx, engine)).findings;
}
