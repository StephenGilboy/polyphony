// The screen-reader suite (ACC-0003): what a package's *.sr.ts file calls,
// screenReaderSuite(site), run by screen-readers.sh on a hosted Mac
// (VoiceOver) or Windows machine (NVDA). For every registered sample the
// heading, landmark and Tab walks; for every form its error flow; for every
// chat its live stream. Each result is recorded by key and kept apart by
// cause, and each scenario's transcript is written beside the results.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test as base, type Page, type TestInfo } from "@playwright/test";
import { describeFindings, findingName, type Finding } from "../findings.ts";
import type { OutsideCause, ScreenReader } from "../results.ts";
import { defectMismatches } from "../speech.ts";
import type { TranscriptStep } from "../transcript.ts";
import { hearChat, hearDefectWith, hearForm, hearWalks, openHearing, sampleOf, type Heard3, type ReaderDefect } from "./hear.ts";
import { quitReader, startReader, type ReaderDriver } from "./reader.ts";
import { ReaderOutside, withOneRetry } from "./retry.ts";
import { engineOf } from "./run.ts";
import { renderSamples, slugOf, type Site } from "./site.ts";
import { readerFromEnv, srOutDir } from "./sr-paths.ts";
import { KEYS, OUTSIDE, RESULT } from "./sr-reporter.ts";
import { TranscriptSecret, writeTranscript } from "./transcript-file.ts";

/** Between a failed start or a lost focus and the one retry (plan Approach 2). */
const RETRY_WAIT_MS = 5_000;

interface ReaderSlot {
  readonly id: ScreenReader;
  readonly driver: ReaderDriver | null;
  readonly outside: OutsideCause | null;
  readonly notes: readonly string[];
}

const test = base.extend<object, { reader: ReaderSlot }>({
  reader: [
    async ({ browser }, use) => {
      const id = readerFromEnv();
      const notes: string[] = [];
      let driver: ReaderDriver | null = null;
      let outside: OutsideCause | null = null;
      try {
        driver = await withOneRetry("reader:not-started", () => startReader(id), { waitMs: RETRY_WAIT_MS, note: (m) => notes.push(m), recover: () => quitReader(id) });
      } catch (e) {
        if (!(e instanceof ReaderOutside)) throw e;
        outside = e.cause;
        notes.push(e.message);
      }
      const out = srOutDir(id);
      mkdirSync(out, { recursive: true });
      const run = {
        reader: id,
        imageOS: process.env["ImageOS"] ?? null,
        imageVersion: process.env["ImageVersion"] ?? null,
        browser: `${browser.browserType().name()} ${browser.version()}`,
        node: process.version,
        guidepup: driver?.versions ?? {},
        notes,
      };
      writeFileSync(join(out, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
      await use({ id, driver, outside, notes });
      if (driver) await driver.stop().catch(() => undefined);
    },
    { scope: "worker", timeout: 5 * 60_000 },
  ],
});

const siteName = (site: Site) => (site.name ?? "site").toLowerCase().replace(/[^a-z0-9-]+/g, "-");
const keyOf = (site: Site, path: string, index: number, scenario: string) => `${siteName(site)}.${slugOf(path).toLowerCase()}.${index}.${scenario}`;

/** The reader, or a recorded outside cause and a failed test. */
function readerOrOutside(slot: ReaderSlot, info: TestInfo): ReaderDriver {
  for (const n of slot.notes) info.annotations.push({ type: "note", description: n });
  if (slot.driver) return slot.driver;
  info.annotations.push({ type: OUTSIDE, description: slot.outside ?? "reader:not-started" });
  throw new Error(`${slot.outside ?? "reader:not-started"}: the reader could not start, twice; nothing on our pages was heard`);
}

/** toContent with its one retry: a reader that won't reach the page twice is outside our pages. */
function contentWithRetry(driver: ReaderDriver, info: TestInfo): (page: Page) => Promise<string> {
  return (page) =>
    withOneRetry("reader:no-focus", () => driver.toContent(page), {
      waitMs: RETRY_WAIT_MS,
      note: (m) => info.annotations.push({ type: "note", description: m }),
      recover: async () => void (await page.reload({ waitUntil: "load" })),
    });
}

/**
 * Records one key's result and writes its transcript; a credential-shaped
 * phrase writes nothing and fails the key. Returns the transcript's refusals
 * (each test expects none), so the test fails as well as the outputs step.
 */
function record(slot: ReaderSlot, info: TestInfo, key: string, findings: readonly Finding[], steps: readonly TranscriptStep[], extraCauses: readonly string[] = []): string[] {
  const causes = new Set<string>(extraCauses);
  for (const f of findings) causes.add(f.check === "sr" ? findingName(f) : "sr:error");
  const refused: string[] = [];
  try {
    writeTranscript(srOutDir(slot.id), `${key}.txt`, steps);
  } catch (e) {
    if (!(e instanceof TranscriptSecret)) throw e;
    causes.add("transcript:secret-shape");
    refused.push(`${key}: transcript:secret-shape (not written)`);
    info.annotations.push({ type: "note", description: e.message });
  }
  info.annotations.push({ type: RESULT, description: JSON.stringify({ key, causes: [...causes] }) });
  return refused;
}

const NO_SECRET = "a transcript held a credential shape, so it was not written";

/** Runs a scenario; a reader failure outside our pages is recorded as such and fails the test. */
async function outsideAware<T>(info: TestInfo, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ReaderOutside) info.annotations.push({ type: OUTSIDE, description: e.cause });
    throw e;
  }
}

/** Every registered sample's walks, every form and every chat of `site`, on this machine's reader. */
export function screenReaderSuite(site: Site): void {
  for (const sample of renderSamples(site)) {
    const walks = ["headings", "landmarks", "tab"] as const;
    const keys = walks.map((w) => keyOf(site, sample.path, sample.index, w));
    test(`${sample.path} (sample ${sample.index}): heading, landmark and Tab walks`, { annotation: { type: KEYS, description: JSON.stringify(keys) } }, async ({ browser, browserName, reader }, info) => {
      const driver = readerOrOutside(reader, info);
      const { opened, where, findings: opening } = await openHearing(browser, site, sample, engineOf(browserName));
      try {
        const heard = await outsideAware(info, () => hearWalks(driver, opened.page, where, { toContent: contentWithRetry(driver, info) }));
        const all: Finding[] = [...opening];
        const refused: string[] = [];
        for (const w of walks) {
          const r = heard.get(w) ?? { findings: [], steps: [] };
          refused.push(...record(reader, info, keyOf(site, sample.path, sample.index, w), [...opening, ...r.findings], r.steps));
          all.push(...r.findings);
        }
        expect.soft(refused, NO_SECRET).toEqual([]);
        expect(all, describeFindings(all)).toEqual([]);
      } finally {
        await opened.context.close();
      }
    });
  }

  const scenario = (path: string, kind: "form" | "chat", run: (driver: ReaderDriver, page: Page, where: { page: string; mode: string }, toContent: (page: Page) => Promise<string>) => Promise<Heard3>) => {
    const sample = sampleOf(site, path);
    const key = keyOf(site, sample.path, sample.index, kind);
    test(`${path}: ${kind === "form" ? "form error flow" : "chat stream"}`, { annotation: { type: KEYS, description: JSON.stringify([key]) } }, async ({ browser, browserName, reader }, info) => {
      const driver = readerOrOutside(reader, info);
      const { opened, where, findings: opening } = await openHearing(browser, site, sample, engineOf(browserName));
      try {
        const r = await outsideAware(info, () => run(driver, opened.page, where, contentWithRetry(driver, info)));
        const all = [...opening, ...r.findings];
        expect.soft(record(reader, info, key, all, r.steps), NO_SECRET).toEqual([]);
        expect(all, describeFindings(all)).toEqual([]);
      } finally {
        await opened.context.close();
      }
    });
  };
  for (const form of site.forms) scenario(form.path, "form", (d, page, where, toContent) => hearForm(d, page, form, where, toContent));
  for (const chat of site.chats) scenario(chat.path, "chat", (d, page, where, toContent) => hearChat(d, page, chat, where, toContent));
}

/** One reader defect fixture: exactly the findings stated for this reader, nothing else. */
export function readerDefectTest(fx: ReaderDefect): void {
  const key = keyOf(fx.site, "/", 0, fx.scenario);
  test(`the "${fx.name}" fixture's ${fx.scenario} finds exactly what is stated for this reader`, { annotation: { type: KEYS, description: JSON.stringify([key]) } }, async ({ browser, browserName, reader }, info) => {
    const driver = readerOrOutside(reader, info);
    const must = fx.must[reader.id];
    const r = await outsideAware(info, () => hearDefectWith(driver, browser, fx, engineOf(browserName), contentWithRetry(driver, info)));
    const mismatches = defectMismatches(r.findings, must, fx.may);
    expect.soft(record(reader, info, key, [], r.steps, mismatches.length ? ["sr:fixture-mismatch"] : []), NO_SECRET).toEqual([]);
    expect(mismatches, `${mismatches.join("\n")}\n\n${describeFindings(r.findings)}`).toEqual([]);
  });
}
