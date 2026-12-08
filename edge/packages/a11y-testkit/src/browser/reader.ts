// The reader drivers (ACC-0003, plan Approach 2): VoiceOver (Playwright's
// WebKit, headed), NVDA (Chrome, headed) and the virtual reader (ACC-0002's,
// in the page). Each brings the reader to the page's content, takes one step
// of a walk, and listens to everything said while a form or a stream runs.
// Keys go to the reader (Guidepup) for walks; Enter for a stream goes through
// the page, as the trial run found Guidepup's keys don't always reach it.

import { createRequire } from "node:module";
import type { Page } from "@playwright/test";
import type { NVDA, VoiceOver } from "@guidepup/guidepup";
import { parsePhrase } from "../announcements.ts";
import type { Walk } from "../speech.ts";
import { VOCAB, type ReaderId, type Vocab } from "../speech-vocab.ts";
import type { Heard } from "../stream.ts";
import * as listen from "./listen.ts";
import { listenNvda } from "./nvda-listen.ts";
import { ReaderOutside } from "./retry.ts";
import { ORIGIN } from "./serve.ts";
import { listenVoiceOver, pollerLost } from "./vo-listen.ts";

/** Everything a reader said while it listened, with arrival times. */
export interface Listener {
  heard(): Promise<readonly Heard[]>;
  /** Drops what was heard so far. */
  clear(): Promise<void>;
  stop(): Promise<void>;
}

export interface ReaderDriver {
  readonly id: ReaderId;
  readonly vocab: Vocab;
  /** Brings the reader to the top of the page's content; returns what it said on arriving. */
  toContent(page: Page): Promise<string>;
  /** One step of a walk; returns what the reader said for it. */
  step(page: Page, walk: Walk): Promise<string>;
  /** Starts listening to everything the reader says. */
  listen(page: Page): Promise<Listener>;
  /** Versions for run.json. */
  readonly versions: Readonly<Record<string, string>>;
  stop(): Promise<void>;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const require = createRequire(import.meta.url);

/** Quiet after a Guidepup step before the next key (plan Approach 4's pacing). */
const STEP_SETTLE_MS = 300;

function guidepupVersions(): Record<string, string> {
  const v = (p: string) => (require(`${p}/package.json`) as { version: string }).version;
  return { "@guidepup/guidepup": v("@guidepup/guidepup"), "@guidepup/playwright": v("@guidepup/playwright"), "@guidepup/setup": v("@guidepup/setup") };
}

/** The test hook for an induced outside failure (READER_FAIL_START=1): the reader refuses to start. */
function failStartHook(): void {
  if (process.env["READER_FAIL_START"] === "1") throw new Error("READER_FAIL_START=1: the reader was told not to start (test hook)");
}

const phrases = (log: readonly string[]) => log.map((p) => p.trim()).filter((p) => p !== "").join(", ");

// ------------------------------------------------------------- VoiceOver

export async function startVoiceOver(): Promise<ReaderDriver> {
  failStartHook();
  const { voiceOver } = require("@guidepup/guidepup") as { voiceOver: VoiceOver };
  const { navigateVoiceOverToWebContent } = require("@guidepup/playwright/lib/navigateVoiceOverToWebContent.js") as {
    navigateVoiceOverToWebContent: (o: { voiceOver: VoiceOver; page: Page; applicationId: string }) => Promise<void>;
  };
  await voiceOver.start();
  return {
    id: "voiceover",
    vocab: VOCAB.voiceover,
    versions: guidepupVersions(),
    async toContent(page) {
      await page.bringToFront();
      await navigateVoiceOverToWebContent({ voiceOver, page, applicationId: "org.webkit.Playwright" });
      return voiceOver.lastSpokenPhrase();
    },
    async step(_page, walk) {
      await voiceOver.clearSpokenPhraseLog();
      if (walk === "headings") await voiceOver.nextHeading();
      else if (walk === "landmarks") await voiceOver.nextLandmark();
      // WebKit on macOS skips links on Tab unless Option is held (Safari's default too).
      else await voiceOver.press("Alt+Tab");
      await delay(STEP_SETTLE_MS);
      return phrases(await voiceOver.spokenPhraseLog());
    },
    async listen() {
      const l = await listenVoiceOver();
      return {
        heard: async () => l.heard,
        clear: async () => l.clear(),
        stop: async () => {
          const counts = await l.stop();
          if (pollerLost(counts)) throw new ReaderOutside("reader:no-focus", `VoiceOver's scripting stopped answering: ${counts.errors} of ${counts.reads} reads failed`);
        },
      };
    },
    async stop() {
      await voiceOver.stop();
    },
  };
}

// ------------------------------------------------------------------ NVDA

/** After an NVDA key, how long the relay must be quiet before the step's speech is taken as whole. */
const NVDA_QUIET_MS = 700;
const NVDA_STEP_LIMIT_MS = 8_000;
/** After reaching the page, how long the relay must be quiet before the first key. */
const NVDA_SETTLE_MS = 1_500;

export async function startNvda(): Promise<ReaderDriver> {
  failStartHook();
  type Command = Parameters<NVDA["perform"]>[0];
  const { nvda, NVDAKeyCodeCommands } = require("@guidepup/guidepup") as { nvda: NVDA; NVDAKeyCodeCommands: { exitFocusMode: Command; toggleBetweenBrowseAndFocusMode: Command } };
  const { navigateNVDAtoWebContent } = require("@guidepup/playwright/lib/navigateNVDAtoWebContent.js") as {
    navigateNVDAtoWebContent: (o: { nvda: NVDA; page: Page; applicationName: string }) => Promise<void>;
  };
  await nvda.start();
  // Guidepup's own capture of a key's speech stops at NVDA's first chunk
  // ("banner landmark" without the link after it), as this branch's first
  // runs showed; the relay hears every speak message, so each step takes
  // what the relay heard until it is quiet.
  const relay = await listenNvda();
  const quietFor = async (quietMs: number, limitMs: number): Promise<void> => {
    const start = Date.now();
    let n = relay.heard.length;
    let since = Date.now();
    while (Date.now() - since < quietMs && Date.now() - start < limitMs) {
      await delay(100);
      if (relay.heard.length !== n) {
        n = relay.heard.length;
        since = Date.now();
      }
    }
  };
  const said = async (action: () => Promise<void>): Promise<string> => {
    relay.clear();
    await action();
    await quietFor(NVDA_QUIET_MS, NVDA_STEP_LIMIT_MS);
    return phrases(relay.heard.map((h) => h.text));
  };
  return {
    id: "nvda",
    vocab: VOCAB.nvda,
    versions: guidepupVersions(),
    async toContent(page) {
      await page.bringToFront();
      await navigateNVDAtoWebContent({ nvda, page, applicationName: "Google Chrome" });
      // A walk starts from the top in browse mode: nothing focused (an input
      // would keep NVDA in focus mode), out of focus mode, then Control+Home.
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
      await nvda.perform(NVDAKeyCodeCommands.exitFocusMode, { capture: false });
      // NVDA reads a freshly loaded page before its browse mode takes keys;
      // a key pressed before then is lost (this branch's third run: silent
      // walks and Tab from the wrong place after a reload).
      await quietFor(NVDA_SETTLE_MS, NVDA_STEP_LIMIT_MS);
      const tried: string[] = [];
      for (let i = 0; i < 3; i++) {
        const arrival = await said(() => nvda.press("Control+Home"));
        if (arrival.trim() !== "") return arrival;
        if (i === 0) {
          // Silent Control+Home: NVDA may be in focus mode with nothing to
          // edit. Toggle; if that turned focus mode on, toggle back.
          const mode = await said(() => nvda.perform(NVDAKeyCodeCommands.toggleBetweenBrowseAndFocusMode, { capture: false }));
          tried.push(`toggle: ${mode || "(nothing)"}`);
          if (/\bfocus mode\b/i.test(mode)) tried.push(`toggle back: ${(await said(() => nvda.perform(NVDAKeyCodeCommands.toggleBetweenBrowseAndFocusMode, { capture: false }))) || "(nothing)"}`);
        } else {
          // On a page with nothing focusable, Guidepup's helper ends by
          // moving to the next focusable item, which is outside the page.
          // A click on plain text puts the system focus back in the document.
          await page.bringToFront();
          await page.locator("h1, h2, p").first().click({ timeout: 5_000 }).catch(() => page.locator("body").click());
          await quietFor(NVDA_SETTLE_MS, NVDA_STEP_LIMIT_MS);
          tried.push("clicked plain text in the page");
        }
      }
      throw new Error(`NVDA said nothing after Control+Home, three times: it is not in the page (${tried.join("; ")}; last spoken: ${await nvda.lastSpokenPhrase().catch(() => "?")})`);
    },
    async step(_page, walk) {
      return said(async () => {
        if (walk === "headings") await nvda.nextHeading();
        else if (walk === "landmarks") await nvda.nextLandmark();
        else await nvda.press("Tab");
      });
    },
    async listen() {
      const l = await listenNvda();
      return {
        heard: async () => l.heard,
        clear: async () => l.clear(),
        stop: async () => {
          l.stop();
          if (l.closedEarly) throw new ReaderOutside("reader:no-focus", "the NVDA relay closed while listening; what was heard is incomplete");
        },
      };
    },
    async stop() {
      relay.stop();
      await nvda.stop();
    },
  };
}

// --------------------------------------------------------- the virtual one

const VSR = `${ORIGIN}/__a11y/vsr.js`;

interface Rec {
  __a11yRecorder?: { virtual: { perform(c: string): Promise<void> } };
}

async function drained(page: Page): Promise<string[]> {
  await page.evaluate(() => new Promise((r) => queueMicrotask(() => r(undefined))));
  return (await page.evaluate(listen.drainRecorder)).map((r) => parsePhrase(r.raw).text);
}

/** The virtual reader, in the page: started by toContent, so it follows navigation only when toContent runs again. */
export function virtualReader(): ReaderDriver {
  return {
    id: "virtual",
    vocab: VOCAB.virtual,
    versions: {},
    async toContent(page) {
      await page.evaluate(listen.startRecorder, VSR);
      return "";
    },
    async step(page, walk) {
      await page.evaluate(listen.clearRecorder);
      if (walk === "tab") await page.keyboard.press(process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab");
      else await page.evaluate((cmd) => (window as unknown as Rec).__a11yRecorder?.virtual.perform(cmd), walk === "headings" ? "moveToNextHeading" : "moveToNextLandmark");
      return phrases(await drained(page));
    },
    async listen(page) {
      await page.evaluate(listen.clearRecorder);
      let heard: Heard[] = [];
      // drainRecorder returns everything since the last clear, each with the recorder's own time.
      const take = async () => {
        if (page.isClosed()) return heard;
        await page.evaluate(() => new Promise((r) => queueMicrotask(() => r(undefined)))).catch(() => undefined);
        const raw = await page.evaluate(listen.drainRecorder).catch(() => null);
        if (raw) heard = raw.map((r) => ({ at: Math.round(r.at), text: parsePhrase(r.raw).text }));
        return heard;
      };
      return {
        heard: take,
        clear: async () => {
          await page.evaluate(listen.clearRecorder).catch(() => undefined);
          heard = [];
        },
        stop: async () => undefined,
      };
    },
    async stop() {
      return undefined;
    },
  };
}

/** Starts the reader named; READER_FAIL_START=1 makes it refuse (the induced outside failure). */
export function startReader(id: "voiceover" | "nvda"): Promise<ReaderDriver> {
  return id === "voiceover" ? startVoiceOver() : startNvda();
}

/** Quits a reader that may have half started (between the two tries). */
export async function quitReader(id: "voiceover" | "nvda"): Promise<void> {
  const gp = require("@guidepup/guidepup") as { voiceOver: VoiceOver; nvda: NVDA };
  await (id === "voiceover" ? gp.voiceOver.stop() : gp.nvda.stop()).catch(() => undefined);
}
