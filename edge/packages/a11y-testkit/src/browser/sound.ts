// What a person hears and how a form treats them (ACC-0002; D-121 layer 2,
// D-122, D-123): the ARIA snapshot, the form audit and paste check, the
// error flow with and without JavaScript, and the chat's announcements,
// each returning named findings.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Browser, BrowserContext, Page, Request, TestInfo } from "@playwright/test";
import { checkChat, normalise, parsePhrase, type Announcement } from "../announcements.ts";
import { turnsAutofillOff, validAutocomplete } from "../autocomplete.ts";
import type { Finding } from "../findings.ts";
import { compareSnapshot, SNAPSHOT_HELP, type UpdateSnapshots } from "../snapshot.ts";
import * as listen from "./listen.ts";
import { modeLabel, openSample, type Engine, type Mode } from "./run.ts";
import { ORIGIN, serveSite } from "./serve.ts";
import { renderSamples, slugOf, type ChatCase, type FormCase, type RenderedSample, type Site } from "./site.ts";
import { repoRoot } from "./paths.ts";


export const STORY_HELP = "development/backlog/stories/ACC-0002-live-regions-forms-snapshots.md";
const D122 = "requirements/decisions/D-0122-the-chat-speaks-well-to-a-screen-reader.md";
const D123 = "requirements/decisions/D-0123-forms-use-native-html-and-every-form-we.md";
const AUTH = "https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html";
const IDENTIFY = "https://www.w3.org/WAI/WCAG22/Understanding/identify-input-purpose.html";
const ERRORS = "https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html";
const LABELS = "https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html";

/** Fake time before the clock pauses: far above any page load, well below the test timeout. */
export const PAUSE_MARGIN_MS = 30_000;
/** The fake time the clock starts at (a fixed date, so recordings repeat). */
const T0 = Date.UTC(2026, 0, 1);
const STEP_MS = 100;
const CHAT_LIMIT_MS = 120_000;
/** After "Answer complete", keep listening this long, so anything said after it is caught. */
const AFTER_COMPLETE_MS = 3_000;

const plainMode = (engine: Engine, site: Site): Mode => ({ engine, scheme: "light", width: 1280, accent: site.accents[0] ?? "", forcedColors: false, reducedMotion: false, contrastMore: false });

const sampleOf = (site: Site, path: string): RenderedSample => {
  const s = renderSamples(site).find((x) => x.path === path);
  if (!s) throw new Error(`no sample for ${path}`);
  return s;
};

const toAnnouncements = (raw: readonly listen.RawAnnouncement[]): Announcement[] =>
  raw.map((r) => {
    const { text, politeness } = parsePhrase(r.raw);
    const t = normalise(text);
    const region = politeness === null ? null : (r.regions.find((g) => normalise(g.text).includes(t))?.path ?? r.regions[0]?.path ?? null);
    return { text: t, politeness, at: r.at, region };
  });

async function startReader(page: Page): Promise<number> {
  return page.evaluate(listen.startRecorder, `${ORIGIN}/__a11y/vsr.js`);
}

async function heard(page: Page): Promise<Announcement[]> {
  return toAnnouncements(await page.evaluate(listen.drainRecorder));
}

/** Clears the log, focuses `selector`, and returns what was spoken. */
async function spokenOnFocus(page: Page, selector: string): Promise<string | null> {
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.evaluate(() => new Promise((r) => queueMicrotask(() => r(undefined))));
  await page.evaluate(listen.clearRecorder);
  if (!(await page.evaluate(listen.focusBySelector, selector))) return null;
  await page.evaluate(() => new Promise((r) => queueMicrotask(() => r(undefined))));
  return (await heard(page)).map((a) => a.text).join(" | ");
}

// -------------------------------------------------------- ARIA snapshots

/** A snapshot file's path from the repo root, or as given outside the repo. */
function shortPath(file: string): string {
  try {
    return relative(repoRoot(dirname(file)), file);
  } catch {
    return file;
  }
}

/**
 * Beside the spec file: <spec dir>/__aria__/<spec file>/<site>.<slug>.<index>.aria.yml.
 * The spec file is the one the test's title path starts from (a11ySuite's
 * tests are declared in this package, but run from the Worker's spec).
 */
export function ariaSnapshotFile(info: Pick<TestInfo, "titlePath" | "project">, site: Site, sample: RenderedSample, engine?: Engine): string {
  const spec = join(info.project.testDir, info.titlePath[0] ?? "unknown.spec.ts");
  const suffix = engine ? `.${engine}` : "";
  return join(dirname(spec), "__aria__", basename(spec), `${site.name ?? "site"}.${slugOf(sample.path)}.${sample.index}${suffix}.aria.yml`);
}

/** The page's ARIA snapshot, compared exactly with the committed file; written only with --update-snapshots. */
export async function checkAriaSnapshot(
  browser: Browser,
  site: Site,
  sample: RenderedSample,
  engine: Engine,
  file: string,
  update: UpdateSnapshots,
  before?: (page: Page) => Promise<void>,
): Promise<Finding[]> {
  const mode = plainMode(engine, site);
  const findings: Finding[] = [];
  const { context, page } = await openSample(browser, site, sample, mode, (f) => findings.push(f));
  try {
    if (before) await before(page);
    const actual = await page.locator("body").ariaSnapshot();
    const committed = existsSync(file) ? readFileSync(file, "utf8") : null;
    const outcome = compareSnapshot(actual, committed, update);
    const where = shortPath(file);
    if (outcome.kind === "written") {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, actual.endsWith("\n") ? actual : `${actual}\n`);
    } else if (outcome.kind === "missing") {
      findings.push({ check: "snapshot", page: sample.path, mode: modeLabel(mode), rule: "missing", selector: where, help: SNAPSHOT_HELP, message: `no ARIA snapshot is committed at ${where}; run pnpm a11y --update-snapshots and commit it` });
    } else if (outcome.kind === "changed") {
      findings.push({ check: "snapshot", page: sample.path, mode: modeLabel(mode), rule: "changed", selector: where, help: SNAPSHOT_HELP, message: `the accessibility tree differs from ${where}:\n${outcome.diff}` });
    }
  } finally {
    await context.close();
  }
  return findings;
}

// ------------------------------------------------ form audit and paste

/** D-123's audit of every control on the page, and 3.3.8's paste check on password and one-time-code fields. */
export async function checkFormAudit(browser: Browser, site: Site, sample: RenderedSample, engine: Engine): Promise<Finding[]> {
  const mode = plainMode(engine, site);
  const label = modeLabel(mode);
  const findings: Finding[] = [];
  const f = (rule: string, selector: string, help: string, message: string) => findings.push({ check: "form", page: sample.path, mode: label, rule, selector, help, message });
  const { context, page } = await openSample(browser, site, sample, mode, (x) => findings.push(x));
  try {
    const facts = await page.evaluate(listen.formFacts);
    const groups = new Map<string, listen.ControlFact[]>();
    for (const c of facts.controls) {
      if (!c.labelled) f("label", c.selector, LABELS, "the control has no <label> or aria-labelledby; a placeholder or aria-label alone is not a label (D-123)");
      if (c.required && !/required/i.test(c.words)) f("required-text", c.selector, LABELS, 'the control is required but its label, legend and description never say "required" in words');
      for (const d of c.describedBy) if (!d.exists || d.text === "") f("describedby", c.selector, D123, `aria-describedby names #${d.id}, which ${d.exists ? "is empty" : "does not exist"}`);
      if (c.autocomplete !== null) {
        if (!validAutocomplete(c.autocomplete)) f("autocomplete", c.selector, IDENTIFY, `autocomplete="${c.autocomplete}" is not a valid autofill token list`);
        else if (turnsAutofillOff(c.autocomplete) && (c.kind === "password" || facts.pasteFields.includes(c.selector))) f("autocomplete", c.selector, AUTH, "a password or one-time-code field turns autofill off, so a password manager can't fill it (3.3.8)");
      }
      if ((c.kind === "radio" || c.kind === "checkbox") && c.name) groups.set(c.name, [...(groups.get(c.name) ?? []), c]);
    }
    for (const [name, members] of groups) if (members.length > 1 && members.some((m) => !m.inLegendFieldset)) f("group", name, LABELS, `the ${members.length} choices named ${name} are not in a fieldset with a legend`);
    for (const h of facts.orphanHints) f("describedby", h, D123, "a hint or error that no control's aria-describedby references");
    for (const s of facts.disabledSubmits) f("disabled-submit", s, D123, "a submit button is disabled; say what is missing instead (D-123)");
    for (const field of facts.pasteFields) {
      const cancelled = await page.evaluate(listen.pasteCancelled, field);
      if (cancelled.paste || cancelled.beforeinput) {
        f("paste-blocked", field, AUTH, `pasting into the field is cancelled (${[cancelled.paste ? "paste" : "", cancelled.beforeinput ? "beforeinput" : ""].filter(Boolean).join(", ")})`);
        continue;
      }
      const input = page.locator(field);
      await input.fill("");
      await input.focus();
      await page.keyboard.insertText("123456");
      if ((await input.inputValue()) !== "123456") f("paste-refused", field, AUTH, "text inserted as a paste is not all kept");
    }
  } finally {
    await context.close();
  }
  return findings;
}

// ------------------------------------------------------- the error flow

interface FlowField {
  readonly name: string;
  readonly typed: string;
  readonly selector: string;
  readonly id: string;
}

/**
 * Fills the form's refused values and clicks its submit button. `submitted`
 * says whether a navigation has started. `loseFirstClick` is a test seam
 * (FU-1068): the first click is never sent, as when the browser drops it.
 */
async function fillAndSubmit(page: Page, form: FormCase, scripts: boolean, submitted: () => boolean, loseFirstClick = false): Promise<FlowField[]> {
  const root = page.locator(form.form);
  const fields: FlowField[] = [];
  for (const [name, typed] of Object.entries(form.invalid)) {
    const field = root.locator(`[name="${name}"]`).first();
    await field.fill(typed);
    const id = (await field.getAttribute("id")) ?? "";
    fields.push({ name, typed, id, selector: id ? `#${id}` : `[name="${name}"]` });
  }
  const button = root.locator('button[type="submit"], button:not([type]), input[type="submit"]').first();
  if (!loseFirstClick) await button.click();
  // FU-1068: Playwright's Firefox now and then reports a click the page never
  // got: click once more, only when that happened. A click that lands takes
  // focus off the field filled last, in every engine, so the field must still
  // have it. With JavaScript on, a script can put focus back after a click
  // that did land, so the page is asked too (markSubmits); with it off, no
  // script can. The page is read first: were it the answer's page,
  // `submitted` is already true.
  const last = fields.at(-1);
  const stillThere = last !== undefined && (await root.locator(`[name="${last.name}"]:focus`).count().catch(() => 0)) > 0;
  const landed = scripts && stillThere && (await readMark(page, CLICK_MARK));
  if (stillThere && !landed && !submitted()) await button.click();
  return fields;
}

/** The checks both paths share, through Playwright locators only (no page script needed). */
async function flowChecks(page: Page, form: FormCase, fields: readonly FlowField[], f: (rule: string, selector: string, help: string, message: string) => void): Promise<void> {
  const first = fields.find((x) => x.id);
  const focusOnSummary = first ? await page.locator(`:focus:has(a[href="#${first.id}"]), a:focus[href="#${first.id}"]`).count() : 0;
  if (focusOnSummary === 0) f("summary-focus", form.form, ERRORS, "after a refused submit, focus is not on the error summary (the element that links to each field)");
  for (const x of fields) {
    const field = page.locator(form.form).locator(`[name="${x.name}"]`).first();
    if (x.id && (await page.locator(`a[href="#${x.id}"]`).count()) === 0) f("summary-link", x.selector, ERRORS, "the error summary does not link to this field");
    if ((await field.getAttribute("aria-invalid")) !== "true") f("invalid", x.selector, ERRORS, 'a refused field is not marked aria-invalid="true"');
    const ids = ((await field.getAttribute("aria-describedby")) ?? "").split(/\s+/).filter(Boolean);
    let message = "";
    for (const id of ids) {
      const target = page.locator(`[id="${id}"][data-error]`);
      if ((await target.count()) > 0) message = normalise((await target.first().textContent()) ?? "");
    }
    if (message === "") f("message", x.selector, ERRORS, "a refused field's aria-describedby reaches no [data-error] message");
    if ((await field.inputValue()) !== x.typed) f("lost-input", x.selector, D123, "what was typed into the field is gone after the refused submit");
  }
}

/** The summary's name and each field's message, as a screen reader user hears them on reaching them (JS on). */
async function heardChecks(page: Page, fields: readonly FlowField[], afterSubmit: readonly Announcement[] | null, f: (rule: string, selector: string, help: string, message: string) => void, formSelector: string): Promise<void> {
  const first = fields.find((x) => x.id);
  const summary = first
    ? await page.evaluate((id) => {
        const link = document.querySelector(`a[href="#${id}"]`);
        const box = link?.closest("[tabindex]") ?? null;
        if (!box) return null;
        if (!box.id) box.id = "a11y-testkit-summary";
        const name = (box.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .map((i) => document.getElementById(i)?.textContent ?? "")
          .join(" ")
          .trim() || (box.getAttribute("aria-label") ?? "");
        return { selector: `#${box.id}`, name: name.replace(/\s+/g, " ").trim() };
      }, first.id)
    : null;
  if (!summary || summary.name === "") {
    f("summary-spoken", formSelector, ERRORS, "there is no focusable, named error summary to hear");
  } else {
    if (afterSubmit && !afterSubmit.some((a) => a.politeness === null && a.text.includes(summary.name))) f("summary-spoken", formSelector, ERRORS, `after submit, "${summary.name}" was not spoken`);
    const spoken = await spokenOnFocus(page, summary.selector);
    if (spoken === null || !spoken.includes(summary.name)) f("summary-spoken", formSelector, ERRORS, `reaching the summary does not speak "${summary.name}"`);
  }
  for (const x of fields) {
    const message = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const ids = (el?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      return ids.map((i) => document.getElementById(i)).filter((e) => e?.hasAttribute("data-error")).map((e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim()).join(" ");
    }, x.selector);
    if (message === "") continue; // already form:message
    const spoken = await spokenOnFocus(page, x.selector);
    if (spoken === null || !spoken.includes(message)) f("message", x.selector, ERRORS, `reaching the field does not speak its message "${message}"`);
  }
}

async function newContext(browser: Browser, site: Site, mode: Mode, scripts: boolean): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: mode.width, height: 800 },
    deviceScaleFactor: 1,
    colorScheme: mode.scheme,
    reducedMotion: "no-preference",
    serviceWorkers: "block",
    javaScriptEnabled: scripts,
    // Firefox seeds localStorage by loading the origin with script, which
    // never finishes when JavaScript is off; and with JavaScript off no
    // accent script runs to read it, so the no-JS context gets none.
    ...(scripts ? { storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: site.accentStorageKey, value: mode.accent }] }] } } : {}),
  });
}

/** Opens the Worker's answer with JavaScript on but none of the page's own scripts, only the reader: what a no-JS visitor's screen reader hears. */
export async function openHeard(browser: Browser, site: Site, path: string, html: string, mode: Mode, record: (f: Finding) => void, label = modeLabel(mode)): Promise<{ context: BrowserContext; page: Page }> {
  const context = await newContext(browser, site, mode, true);
  try {
    await serveSite(context, site, { path, html }, label, record, { blockPageScripts: true });
    const page = await context.newPage();
    await page.goto(ORIGIN + path, { waitUntil: "load" });
    await startReader(page);
    return { context, page };
  } catch (e) {
    await context.close();
    throw e;
  }
}

/** How long the answer gets for the browser to apply `autofocus` after load. */
const AUTOFOCUS_SETTLE_MS = 2_000;
/** With JavaScript on, how long a submit gets to start a navigation before it counts as answered on the page. */
const SUBMIT_GRACE_MS = 250;
/** The most a submit's navigation, its answer and the answer's load may take. */
const SUBMIT_LIMIT_MS = 10_000;

type SubmitOutcome = "on-page" | "answered" | "failed";

/** Where the testkit's own submit listener leaves its verdict on the page. */
const SUBMIT_MARK = "__a11ySubmitPrevented";
/** Where the testkit's own click listener records that the page got a click (FU-1068). */
const CLICK_MARK = "__a11yClicked";

/**
 * Before the submit, with JavaScript on: a listener on window, added after
 * the page's own scripts ran, so it sees each submit after the form's and
 * the document's handlers and records whether one of them prevented it. A
 * second one, capturing, records that the page got a click at all.
 */
async function markSubmits(page: Page): Promise<void> {
  await page.evaluate(
    ([submitMark, clickMark]) => {
      const marks = window as unknown as Record<string, unknown>;
      window.addEventListener("submit", (e) => {
        marks[submitMark] = e.defaultPrevented;
      });
      window.addEventListener("click", () => (marks[clickMark] = true), { capture: true });
    },
    [SUBMIT_MARK, CLICK_MARK] as const,
  );
}

/**
 * Whether one of markSubmits' marks is set: SUBMIT_MARK only when the page's
 * own script prevented the last submit. A page that has already gone (the
 * post started) reads as not set.
 */
async function readMark(page: Page, mark: string): Promise<boolean> {
  try {
    return (await page.evaluate((m) => (window as unknown as Record<string, unknown>)[m] === true, mark)) === true;
  } catch {
    return false;
  }
}

/**
 * Watches the page's main frame from before the submit: whether the submit
 * starts a navigation, and whether that navigation gets an answer, so a form
 * a script answers on the page and a form the server answers are each
 * followed (D-123: the server answers the same way with or without JavaScript).
 * `navEventDelayMs` is a test seam (FU-691): it delays this watcher's view
 * of the navigation's start, as a busy browser does.
 */
function watchSubmit(page: Page, navEventDelayMs = 0): { begun: () => boolean; outcome: (startWithinMs: number, scripts: boolean) => Promise<SubmitOutcome>; loaded: Promise<boolean> } {
  let resolveStart: () => void = () => undefined;
  const start = new Promise<void>((r) => (resolveStart = r));
  let begun = false;
  const started = () => {
    begun = true;
    resolveStart();
  };
  let settled: (o: "answered" | "failed") => void = () => undefined;
  const settle = new Promise<"answered" | "failed">((r) => (settled = r));
  const isNav = (r: Request) => {
    try {
      return r.isNavigationRequest() && r.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  page.on("request", (r) => (isNav(r) ? (navEventDelayMs > 0 ? setTimeout(started, navEventDelayMs) : started()) : undefined));
  page.on("response", (r) => (isNav(r.request()) ? settled("answered") : undefined));
  page.on("requestfailed", (r) => (isNav(r) ? settled("failed") : undefined));
  // Registered before the submit: the first document is already loaded, so
  // waitForLoadState would return at once.
  const loaded = page.waitForEvent("load", { timeout: SUBMIT_LIMIT_MS }).then(
    () => true,
    () => false,
  );
  const within = <T,>(ms: number, p: Promise<T>, otherwise: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(otherwise), ms))]);
  return {
    begun: () => begun,
    loaded,
    async outcome(startWithinMs, scripts) {
      // FU-691: no navigation seen within the grace is "on the page" only
      // when the page's script prevented the submit. One nobody prevented is
      // posting, however late the browser starts it, so it is awaited.
      const inTime = (await within(startWithinMs, start.then(() => true), false)) || (scripts && !(await readMark(page, SUBMIT_MARK)) && (await within(SUBMIT_LIMIT_MS, start.then(() => true), false)));
      if (!inTime) return "on-page";
      return within(SUBMIT_LIMIT_MS, settle, "failed");
    },
  };
}

/**
 * D-123's error flow for one form, with JavaScript and without. With
 * JavaScript, a form its script answers on the page is checked in place; a
 * submit that posts is followed to the Worker's answer, as without
 * JavaScript. A submit that posts and isn't answered by the form case's
 * `respond` (an action that points elsewhere, say) is form:not-handled.
 */
export async function checkFormFlow(browser: Browser, site: Site, form: FormCase, engine: Engine, o: { readonly navEventDelayMs?: number; readonly loseFirstClick?: boolean } = {}): Promise<Finding[]> {
  const sample = sampleOf(site, form.path);
  const findings: Finding[] = [];
  for (const scripts of [true, false]) {
    const mode = plainMode(engine, site);
    const label = `${modeLabel(mode)} ${scripts ? "with JavaScript" : "without JavaScript"}`;
    const f = (rule: string, selector: string, help: string, message: string) => findings.push({ check: "form", page: form.path, mode: label, rule, selector, help, message });
    const record = (x: Finding) => findings.push(x);
    let answer: string | null = null;
    const context = await newContext(browser, site, mode, scripts);
    try {
      await serveSite(context, site, { path: sample.path, html: sample.html }, label, record, { onFormAnswer: (_p, html) => (answer = html) });
      const page = await context.newPage();
      await page.goto(ORIGIN + sample.path, { waitUntil: "load" });
      if (scripts) await startReader(page);
      if (scripts) await markSubmits(page);
      const submit = watchSubmit(page, o.navEventDelayMs);
      const fields = await fillAndSubmit(page, form, scripts, submit.begun, o.loseFirstClick);
      // Without JavaScript a submit can only post; with it, a script that
      // answers on the page starts no navigation.
      const outcome = await submit.outcome(scripts ? SUBMIT_GRACE_MS : SUBMIT_LIMIT_MS, scripts);
      if (outcome === "on-page" && scripts) {
        await page.evaluate(() => new Promise((r) => queueMicrotask(() => r(undefined))));
        const afterSubmit = await heard(page);
        await flowChecks(page, form, fields, f);
        await heardChecks(page, fields, afterSubmit, f, form.form);
        continue;
      }
      if (outcome !== "answered" || answer === null) {
        f("not-handled", form.form, D123, outcome === "on-page" ? "submitting without JavaScript did not post the form" : "the form posted, but not to its form case's respond, so the Worker's answer was never shown");
        continue;
      }
      // The answer is a new document: wait for its load event, then for the
      // browser to apply autofocus, which it does at a later rendering step,
      // not at load. A page with no autofocus waits the bound and gets its
      // summary-focus finding.
      await submit.loaded;
      await page.locator(":focus").waitFor({ state: "attached", timeout: AUTOFOCUS_SETTLE_MS }).catch(() => undefined);
      await flowChecks(page, form, fields, f);
      if (scripts) {
        // The reader on the first page went with it: start one on the answer.
        await startReader(page);
        await heardChecks(page, fields, null, f, form.form);
        continue;
      }
      if ((await page.locator('noscript [data-error], noscript a[href^="#"]').count()) > 0) f("noscript-unheard", form.form, D123, "the summary or a message is inside <noscript>, so a visitor with JavaScript never hears it; render it for everyone");
      const heardPage = await openHeard(browser, site, form.path, answer, mode, record, label);
      try {
        await heardChecks(heardPage.page, fields, null, f, form.form);
      } finally {
        await heardPage.context.close();
      }
    } finally {
      await context.close();
    }
  }
  return findings;
}

// --------------------------------------------------------------- chats

/** Whether any answer article is busy, and the first article that is itself a live region. */
function articleState(): { busy: boolean; live: string | null } {
  const articles = [...document.querySelectorAll("article")];
  const busy = articles.some((a) => a.getAttribute("aria-busy") === "true");
  const live = articles.find((a) => {
    const l = a.getAttribute("aria-live");
    const r = a.getAttribute("role");
    return (l !== null && !/^off$/i.test(l)) || r === "status" || r === "log" || r === "alert";
  });
  return { busy, live: live ? (live.id ? `#${live.id}` : "article") : null };
}

/** Records one answer of a chat in fake time; the raw recording, for determinism tests. */
export async function recordChat(browser: Browser, site: Site, chat: ChatCase, engine: Engine): Promise<Announcement[]> {
  return (await listenToChat(browser, site, chat, engine)).recording;
}

async function listenToChat(browser: Browser, site: Site, chat: ChatCase, engine: Engine): Promise<{ recording: Announcement[]; findings: Finding[] }> {
  const sample = sampleOf(site, chat.path);
  const mode = plainMode(engine, site);
  const label = modeLabel(mode);
  const findings: Finding[] = [];
  const f = (rule: string, selector: string, help: string, message: string) => findings.push({ check: "chat", page: chat.path, mode: label, rule, selector, help, message });
  const context = await newContext(browser, site, mode, true);
  try {
    await serveSite(context, site, { path: sample.path, html: sample.html }, label, (x) => findings.push(x));
    const page = await context.newPage();
    await page.clock.install({ time: T0 });
    await page.goto(ORIGIN + sample.path, { waitUntil: "load" });
    const now = await startReader(page);
    if (now - T0 >= PAUSE_MARGIN_MS) {
      findings.push({ check: "recorder", page: chat.path, mode: label, rule: "slow-load", selector: chat.path, help: STORY_HELP, message: `loading took ${now - T0} ms of fake time, past the ${PAUSE_MARGIN_MS} ms pause` });
      return { recording: [], findings };
    }
    await page.clock.pauseAt(T0 + PAUSE_MARGIN_MS);
    await page.evaluate(listen.clearRecorder);
    const streams = new Set((chat.endpoints ?? []).filter((e) => e.type === "stream").map((e) => e.path));
    const response = streams.size > 0 ? page.waitForResponse((r) => streams.has(new URL(r.url()).pathname)) : null;
    await page.locator(chat.input).fill(chat.prompt);
    await page.locator(chat.send ?? chat.input).press("Enter");
    // The answer's article is busy from the moment it appears: look before
    // any time passes, since an answer that arrives in one burst finishes at once.
    const first = await page.evaluate(articleState);
    let sawBusy = first.busy;
    let liveArticle: string | null = first.live;
    if (response) {
      await response;
      await page.waitForTimeout(50);
    }
    let doneAt: number | null = null;
    for (let t = 0; t < CHAT_LIMIT_MS; t += STEP_MS) {
      await page.clock.runFor(STEP_MS);
      const state = await page.evaluate(articleState);
      sawBusy ||= state.busy;
      liveArticle ??= state.live;
      if (doneAt === null && (await heard(page)).some((a) => a.politeness !== null && a.text === "Answer complete")) doneAt = t;
      if (doneAt !== null && t - doneAt >= AFTER_COMPLETE_MS) break;
    }
    const recording = await heard(page);
    findings.push(...checkChat(recording, chat.expect, { page: chat.path, mode: label }));
    sawBusy ||= await page.evaluate(listen.recorderSawBusy);
    if (!sawBusy) f("busy", "(no busy article)", D122, "while the answer streamed, no article was aria-busy=\"true\"");
    if (liveArticle) f("busy", liveArticle, D122, "the answer's article is itself a live region; only the status region may speak");
    const focused = await page.evaluate((sel) => document.activeElement === document.querySelector(sel), chat.input);
    if (!focused) f("focus-moved", chat.input, D122, "after sending, focus is no longer in the question box");
    return { recording, findings };
  } finally {
    await context.close();
  }
}

/** D-122 on one chat: what was announced, how often, whether the answer was busy, and where focus stayed. */
export async function checkChatCase(browser: Browser, site: Site, chat: ChatCase, engine: Engine): Promise<{ findings: Finding[]; recording: Announcement[] }> {
  return listenToChat(browser, site, chat, engine);
}

