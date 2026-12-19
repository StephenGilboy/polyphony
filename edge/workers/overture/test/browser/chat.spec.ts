// OVT-0006 PR 4: the chat page in a real browser (Chromium), the only proof
// of security 4 (no inline script, no eval, no third-party script but
// Turnstile's, and Trusted Types refuse any HTML sink) and of streaming,
// Stop and focus. The page is the real render function's output with the
// real chat CSP, served with its real assets by a small local server that
// fakes the chat service (/chat/session, /chat/turn, streaming as it goes).
// Turnstile's script is a fake served at Turnstile's own URL, so the CSP
// decides as it would in production. Runs under the a11y step's Playwright
// config; FU-769 turns it on in the gate before OVT-0007's release.
import { readFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { TURNSTILE_SCRIPT, chatView } from "../../src/domain/chat-page.ts";
import { pageHeaders } from "../../src/domain/headers.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { ASSETS_DIR, chatSamples } from "../fixtures/a11y-site.ts";

// Trusted Types and this spec's CSP reports are Chromium's; the plan runs it
// there only, so Overture's playwright.config.ts leaves it out of the other projects.

// Turnstile's own URL (the a11y samples load the suite's stub), faked by the route below.
const HTML = renderPage(chatView({ ...chatSamples[0]!, turnstileScript: TURNSTILE_SCRIPT }));
const HEADERS = pageHeaders("html", false, "chat");
const SITE = "https://example.com";

const event = (kind: string, data: unknown) => `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
const HOSTILE = [
  "<img src=x onerror=alert(1)> <script>alert(2)</script> <iframe src=https://evil.example/></iframe>\n\n",
  "[click](javascript:alert(3)) [data](data:text/html,hi) ![pic](https://evil.example/pixel.png) [away](https://evil.example/) ",
  `[home](${SITE}/) https://evil.example/x`,
].join("");

/** The fake chat service's answers, by question. */
function answer(res: ServerResponse, question: string) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  const steps: (string | number)[] =
    question === "Hostile?"
      ? [event("text", { text: HOSTILE }), event("done", {})]
      : question === "Long?"
        ? [event("text", { text: "Once upon a time" }), 60_000]
        : [event("tool", { tool: "tonic.profile" }), 300, event("text", { text: "First paragraph.\n\n" }), 300, event("text", { text: "Second, with [a link](https://example.com/about)." }), 300, event("done", {})];
  let i = 0;
  const next = () => {
    if (res.destroyed) return;
    const s = steps[i++];
    if (s === undefined) return void res.end();
    if (typeof s === "number") return void setTimeout(next, s);
    res.write(s);
    next();
  };
  next();
}

const PROBES = '<script>window.__inline = "ran";</script>\n<script src="/probe.js"></script>\n</head>';
const PROBE_JS = 'try { (0, eval)("1"); window.__eval = "ran"; } catch (e) { window.__eval = e.name; } try { new Function("return 1")(); window.__func = "ran"; } catch (e) { window.__func = e.name; }';

let server: Server;
let origin = "";
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/chat") return void res.writeHead(200, HEADERS).end(HTML);
    // The same page and CSP with an inline script and a same-origin script that tries eval: both must be refused.
    if (req.method === "GET" && url.pathname === "/chat-probe") return void res.writeHead(200, HEADERS).end(HTML.replace("</head>", PROBES));
    if (req.method === "GET" && url.pathname === "/probe.js") return void res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(PROBE_JS);
    if (req.method === "GET" && url.pathname.startsWith("/assets/") && /^[a-z0-9.-]+$/u.test(url.pathname.slice(8))) {
      const name = url.pathname.slice(8);
      const type = name.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
      return void res.writeHead(200, { "content-type": type }).end(readFileSync(`${ASSETS_DIR}${name}`));
    }
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      if (req.method === "POST" && url.pathname === "/chat/session") return void res.writeHead(200, { "content-type": "application/json" }).end("{}");
      if (req.method === "POST" && url.pathname === "/chat/turn") return answer(res, (JSON.parse(body) as { message: string }).message);
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** A fake Turnstile at Turnstile's URL: renders nothing and passes at once. */
const FAKE_TURNSTILE = `window.turnstile = { render(el, o) { window.__turnstile = o; return "w"; }, execute() { setTimeout(() => window.__turnstile.callback("token"), 20); }, reset() {} };`;

async function open(page: Page) {
  const outside: string[] = [];
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin) return route.continue();
    if (u.href === "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit") return route.fulfill({ status: 200, contentType: "text/javascript", body: FAKE_TURNSTILE });
    outside.push(u.href);
    return route.abort();
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${origin}/chat`);
  await expect(page.locator("#chat-form")).toBeVisible();
  return { outside, errors, violations: () => page.evaluate(() => (window as unknown as { __violations: string[] }).__violations) };
}

async function ask(page: Page, question: string) {
  const box = page.getByLabel("Your question");
  await box.fill(question);
  await page.getByRole("button", { name: "Send" }).click();
}

test.describe("given the chat page in Chromium", () => {
  test("then an answer streams in order with its Tool line, focus stays in the box, and no CSP or Trusted Types violation is reported (acceptance 3, 10, security 4)", async ({ page }) => {
    const { outside, errors, violations } = await open(page);
    await ask(page, "Who are you?");
    const answer = page.locator("#chat-turns article").nth(1);
    await expect(answer).toHaveAttribute("aria-busy", "true");
    await expect(answer.locator(".tools")).toHaveText("Looked up Example Owner's profile");
    await expect(answer.locator(".answer")).toHaveText("First paragraph.");
    await expect(page.locator("#chat-stop")).toBeVisible();
    await expect(answer).toHaveAttribute("aria-busy", "false");
    await expect(answer.locator(".answer p")).toHaveText(["First paragraph.", "Second, with a link (example.com)."]);
    await expect(answer.locator(".answer a")).toHaveAttribute("href", "https://example.com/about");
    await expect(page.getByLabel("Your question")).toBeFocused();
    await expect(page.locator("#chat-stop")).toBeHidden();
    await expect(page.locator("#chat-status")).toHaveText(/Answer complete$/u);
    expect(await violations()).toEqual([]);
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
  });

  test("then Trusted Types refuse an HTML sink, and the CSP refuses inline script and string-to-code (security 4)", async ({ page }) => {
    await open(page);
    const sink = await page.evaluate(() => {
      try {
        document.body.insertAdjacentHTML("beforeend", "<b>x</b>");
        return "ran";
      } catch (e) {
        return (e as Error).name;
      }
    });
    expect(sink).toBe("TypeError");
    await page.goto(`${origin}/chat-probe`);
    await expect(page.locator("#chat-form")).toBeVisible();
    const ran = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return { inline: w["__inline"] ?? "refused", eval: w["__eval"], func: w["__func"], violations: w["__violations"] };
    });
    // Chromium refuses eval and new Function through Trusted Types ('none' allows no policy to make a TrustedScript), before script-src's own check.
    expect(ran).toEqual({ inline: "refused", eval: "EvalError", func: "EvalError", violations: expect.arrayContaining(["script-src-elem inline", "require-trusted-types-for trusted-types-sink"]) });
  });

  test("then a hostile answer renders inert: no image, frame or script, and only allowed links are live (security 1, 2, 6)", async ({ page }) => {
    const { outside, violations } = await open(page);
    await ask(page, "Hostile?");
    const answer = page.locator("#chat-turns article").nth(1);
    await expect(answer).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#chat-turns img, #chat-turns iframe, #chat-turns script")).toHaveCount(0);
    expect(await answer.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual(["https://example.com/"]);
    await expect(answer).toContainText("<img src=x onerror=alert(1)>");
    await expect(answer).toContainText("https://evil.example/x");
    expect(outside).toEqual([]);
    expect(await violations()).toEqual([]);
  });

  test("then Stop is reachable by keyboard while an answer streams, and ends it (acceptance 10)", async ({ page }) => {
    await open(page);
    await ask(page, "Long?");
    const answer = page.locator("#chat-turns article").nth(1);
    await expect(answer.locator(".answer")).toHaveText("Once upon a time");
    await page.getByLabel("Your question").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.locator("#chat-stop")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(answer).toContainText("Stopped.");
    await expect(answer).toHaveAttribute("aria-busy", "false");
    await expect(page.getByLabel("Your question")).toBeFocused();
    await expect(page.getByLabel("Your question")).toHaveValue("Long?");
    await expect(page.locator("#chat-alert")).toHaveText("");
  });

  test("then nothing is written to localStorage, sessionStorage or a cookie (acceptance 6, security 5)", async ({ page }) => {
    await open(page);
    await ask(page, "Who are you?");
    await expect(page.locator("#chat-turns article").nth(1)).toHaveAttribute("aria-busy", "false");
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
  });
});
