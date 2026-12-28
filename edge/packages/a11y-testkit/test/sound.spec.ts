// ACC-0002: what a person hears and how a form treats them, proven on
// fixtures. The clean form and chats find nothing; each defect fixture finds
// exactly its named findings and nothing else; the recorder is exact and
// repeatable; ARIA snapshots compare exactly.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { engineOf } from "../src/browser/run.ts";
import { ariaSnapshotFile, checkAriaSnapshot, checkChatCase, checkFormAudit, checkFormFlow, recordChat } from "../src/browser/sound.ts";
import { renderSamples } from "../src/browser/site.ts";
import { describeFindings, findingKey, type Finding } from "../src/findings.ts";
import { cleanSite, numbersSite, soundDefects } from "../fixtures/site.ts";

const distinct = (names: readonly string[]) => [...new Set(names)].sort();

/** findingKey plus the error-flow path that found it, so a defect only one path catches is pinned to that path. */
const flowKey = (f: Finding) => {
  const path = f.mode.endsWith(" without JavaScript") ? "without JavaScript" : f.mode.endsWith(" with JavaScript") ? "with JavaScript" : `no JavaScript path in mode "${f.mode}"`;
  return `${findingKey(f)} (${path})`;
};

test.describe("the clean form and chats", () => {
  test("given the clean forms, one answered on the page by its script and one with no script that the server answers, when each is submitted with errors with and without JavaScript, then the summary takes focus, links each field, each field is invalid with its message, the summary and messages are spoken, and nothing typed is lost", async ({ browser, browserName }) => {
    for (const form of cleanSite.forms) {
      const findings = await checkFormFlow(browser, cleanSite, form, engineOf(browserName));
      expect(findings, describeFindings(findings)).toEqual([]);
    }
  });

  test("given the server-answered clean form and a browser that starts the post 600 ms late, past the 250 ms grace (FU-691), when it is submitted with errors with JavaScript, then the flow still follows the post to the server's answer and finds nothing", async ({ browser, browserName }) => {
    const plain = cleanSite.forms.find((f) => f.path === "/form-plain");
    expect(plain).toBeDefined();
    const findings = await checkFormFlow(browser, cleanSite, plain!, engineOf(browserName), { navEventDelayMs: 600 });
    expect(findings, describeFindings(findings)).toEqual([]);
  });

  test("given the clean forms and a browser that drops the first click on the submit button (FU-1068), when each is submitted with errors with and without JavaScript, then the button is clicked again and the flow finds nothing", async ({ browser, browserName }) => {
    for (const form of cleanSite.forms) {
      const findings = await checkFormFlow(browser, cleanSite, form, engineOf(browserName), { loseFirstClick: true });
      expect(findings, describeFindings(findings)).toEqual([]);
    }
  });

  test("given every clean sample, when the form audit and paste check run, then every control is labelled, grouped, says required in words, ties hints and errors, has valid autocomplete, no submit is disabled, and paste works", async ({ browser, browserName }) => {
    for (const sample of renderSamples(cleanSite)) {
      const findings = await checkFormAudit(browser, cleanSite, sample, engineOf(browserName));
      expect(findings, describeFindings(findings)).toEqual([]);
    }
  });

  test("given the fixture chat streaming token by token and the chat answering in one burst, when recorded, then Answering once, the Tool call once, each paragraph once when complete, then Answer complete, nothing more often than once a second", async ({ browser, browserName }) => {
    for (const chat of cleanSite.chats) {
      const { findings, recording } = await checkChatCase(browser, cleanSite, chat, engineOf(browserName));
      expect(findings, describeFindings(findings)).toEqual([]);
      expect(recording.filter((a) => a.politeness !== null).map((a) => a.text)).toEqual(["Answering", ...chat.expect.tools, ...chat.expect.paragraphs, "Answer complete"]);
    }
  });

  test("given the timer-driven fixture chat, when recorded twice, then the two recordings are equal, times included", async ({ browser, browserName }) => {
    const chat = cleanSite.chats.find((c) => c.endpoints === undefined);
    if (!chat) throw new Error("no timer-driven chat");
    const a = await recordChat(browser, cleanSite, chat, engineOf(browserName));
    const b = await recordChat(browser, cleanSite, chat, engineOf(browserName));
    expect(b).toEqual(a);
    expect(a.length).toBeGreaterThan(0);
  });
});

test.describe("each sound defect fixture", () => {
  for (const fx of soundDefects) {
    test(`given the "${fx.name}" fixture, when its ${fx.run} check runs, then exactly ${fx.expect.join("; ")} is found`, async ({ browser, browserName }) => {
      const engine = engineOf(browserName);
      const findings: Finding[] = [];
      if (fx.run === "audit") for (const sample of renderSamples(fx.site)) findings.push(...(await checkFormAudit(browser, fx.site, sample, engine)));
      if (fx.run === "flow") for (const form of fx.site.forms) findings.push(...(await checkFormFlow(browser, fx.site, form, engine)));
      if (fx.run === "chat") for (const chat of fx.site.chats) findings.push(...(await checkChatCase(browser, fx.site, chat, engine)).findings);
      expect(distinct(findings.map(fx.run === "flow" ? flowKey : findingKey)), describeFindings(findings)).toEqual(distinct(fx.expect));
    });
  }
});

test.describe("ARIA snapshots", () => {
  const [sample] = renderSamples(numbersSite);
  const file = () => ariaSnapshotFile(test.info(), numbersSite, sample ?? (() => { throw new Error("no sample"); })());

  test("given the committed snapshot of an unchanged page, then it matches", async ({ browser, browserName }) => {
    if (!sample) throw new Error("no sample");
    const findings = await checkAriaSnapshot(browser, numbersSite, sample, engineOf(browserName), file(), test.info().config.updateSnapshots);
    expect(findings, describeFindings(findings)).toEqual([]);
  });

  for (const [what, change] of [
    ["an added element", (page: Page) => page.evaluate(() => document.querySelector("main")?.append(Object.assign(document.createElement("p"), { textContent: "One more line." })))],
    ["a changed name", (page: Page) => page.evaluate(() => void ((document.getElementById("next") as HTMLElement).textContent = "Go on"))],
    ["a two-digit number that changed (Step 12 of 20 to Step 13 of 20)", (page: Page) => page.evaluate(() => void ((document.querySelector("h1") as HTMLElement).textContent = "Step 13 of 20"))],
  ] as const) {
    test(`given ${what}, then the snapshot fails as changed and names the file`, async ({ browser, browserName }) => {
      if (!sample) throw new Error("no sample");
      const findings = await checkAriaSnapshot(browser, numbersSite, sample, engineOf(browserName), file(), "none", change);
      expect(findings.map((f) => `${f.check}:${f.rule}`)).toEqual(["snapshot:changed"]);
      expect(findings[0]?.selector).toContain("__aria__");
    });
  }

  test("given no committed file and no update flag, then the snapshot fails as missing and nothing is written", async ({ browser, browserName }) => {
    if (!sample) throw new Error("no sample");
    const dir = mkdtempSync(join(tmpdir(), "a11y-aria-"));
    try {
      const missing = join(dir, "absent.aria.yml");
      const findings = await checkAriaSnapshot(browser, numbersSite, sample, engineOf(browserName), missing, "default");
      expect(findings.map((f) => `${f.check}:${f.rule}`)).toEqual(["snapshot:missing"]);
      expect(existsSync(missing)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
