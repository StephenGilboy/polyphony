// OVT-0006 PR 4: the chat page in a real browser (Chromium), the only proof
// of security 4 (no inline script, no eval, no third-party script but
// Turnstile's, and Trusted Types refuse any HTML sink) and of streaming,
// Stop and focus. The page is the real render function's output with the
// real chat CSP, served with its real assets, and the chat service is faked
// (/chat/session, /chat/turn, streaming as it goes). Everything is served by
// one Playwright route on a reserved origin, as the a11y testkit serves its
// pages (D-121): no socket, so it runs where the nightly runs it, in a
// network namespace with even loopback down (FU-808).
// Turnstile's script is a fake served at Turnstile's own URL, so the CSP
// decides as it would in production. Runs under the a11y step's Playwright
// config; FU-769 turns it on in the gate before OVT-0007's release.
import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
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

/**
 * The fake chat service's answer to a question, as one Server-Sent Events
 * body. A route answers a request whole, so a pause in the stream is an SSE
 * comment (`: pause <ms>`, which every SSE reader skips) that the page's
 * paced fetch below waits on.
 */
function answer(question: string): string {
  const pause = (ms: number) => `: pause ${ms}\n\n`;
  const steps =
    question === "Hostile?"
      ? [event("text", { text: HOSTILE }), event("done", {})]
      : question === "Long?"
        ? [event("text", { text: "Once upon a time" }), pause(60_000)]
        : [event("tool", { tool: "tonic.profile" }), pause(300), event("text", { text: "First paragraph.\n\n" }), pause(300), event("text", { text: "Second, with [a link](https://example.com/about)." }), pause(300), event("done", {})];
  return steps.join("");
}

/**
 * Runs in the page before its scripts: a /chat/turn answer reaches the page
 * one SSE frame at a time, waiting at each `: pause <ms>` comment, as a
 * network delivers a stream. The request itself still goes through fetch,
 * so the CSP and the route see it; Stop's abort ends the body with the
 * AbortError a real fetch gives. Must reference nothing outside itself.
 */
function pacedFetch() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await real(input, init);
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(href, location.href).pathname !== "/chat/turn" || !res.ok) return res;
    const frames = (await res.text()).split(/(?<=\n\n)/u);
    const signal = init?.signal;
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          try {
            c.error(new DOMException("The user aborted a request.", "AbortError"));
          } catch {
            // Already closed: nothing to end.
          }
        }, { once: true });
        const send = (i: number): void => {
          if (signal?.aborted) return;
          const frame = frames[i];
          if (frame === undefined) return c.close();
          const pause = /^: pause (\d+)\n\n$/u.exec(frame);
          if (pause) {
            timer = setTimeout(() => send(i + 1), Number(pause[1]));
            return;
          }
          c.enqueue(encoder.encode(frame));
          send(i + 1);
        };
        send(0);
      },
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

const PROBES = '<script>window.__inline = "ran";</script>\n<script src="/probe.js"></script>\n</head>';
const PROBE_JS = 'try { (0, eval)("1"); window.__eval = "ran"; } catch (e) { window.__eval = e.name; } try { new Function("return 1")(); window.__func = "ran"; } catch (e) { window.__func = e.name; }';

/** `.test` is reserved (RFC 2606), so this origin can never be a real site. */
const ORIGIN = "https://chat.test";

/** The page, its assets and the fake chat service, all answered by the route. */
function serve(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname;
  const method = req.method();
  if (method === "GET" && path === "/chat") return route.fulfill({ status: 200, headers: HEADERS, body: HTML });
  // The same page and CSP with an inline script and a same-origin script that tries eval: both must be refused.
  if (method === "GET" && path === "/chat-probe") return route.fulfill({ status: 200, headers: HEADERS, body: HTML.replace("</head>", PROBES) });
  if (method === "GET" && path === "/probe.js") return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: PROBE_JS });
  if (method === "GET" && path.startsWith("/assets/") && /^[a-z0-9.-]+$/u.test(path.slice(8))) {
    const name = path.slice(8);
    const type = name.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
    return route.fulfill({ status: 200, contentType: type, body: readFileSync(`${ASSETS_DIR}${name}`) });
  }
  if (method === "POST" && path === "/chat/session") return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  if (method === "POST" && path === "/chat/turn") {
    const { message } = req.postDataJSON() as { message: string };
    return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" }, body: answer(message) });
  }
  return route.fulfill({ status: 404, body: "" });
}

/** A fake Turnstile at Turnstile's URL: renders nothing and passes at once. */
const FAKE_TURNSTILE = `window.turnstile = { render(el, o) { window.__turnstile = o; return "w"; }, execute() { setTimeout(() => window.__turnstile.callback("token"), 20); }, reset() {} };`;
/** One that needs the visitor and is left alone: it says so, then runs out of time. The second check passes. */
const UNSOLVED_TURNSTILE = `let n = 0; window.turnstile = { render(el, o) { window.__turnstile = o; return "w"; }, execute() { n += 1; if (n > 1) return setTimeout(() => window.__turnstile.callback("token"), 20); setTimeout(() => window.__turnstile["before-interactive-callback"](), 20); }, reset() {} };`;

async function open(page: Page, turnstile = FAKE_TURNSTILE) {
  const outside: string[] = [];
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.addInitScript(pacedFetch);
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === ORIGIN) return serve(route);
    if (u.href === "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit") return route.fulfill({ status: 200, contentType: "text/javascript", body: turnstile });
    outside.push(u.href);
    return route.abort();
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${ORIGIN}/chat`);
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
    // From Send to the first text a sighted visitor sees words that say it is working, and nothing that moves (FU-831, D-122).
    await expect(answer.locator(".working")).toBeVisible();
    await expect(answer.locator(".working")).toHaveText("Answering...");
    expect(await answer.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await expect(answer.locator(".tools")).toHaveText("Looked up Example Owner's profile");
    await expect(answer.locator(".answer")).toHaveText("First paragraph.");
    await expect(answer.locator(".working")).toHaveCount(0);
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
    await page.goto(`${ORIGIN}/chat-probe`);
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

  test("then Send pressed again while an answer streams says why nothing is sent, with the box empty or not, and the note goes with the answer (FU-966)", async ({ page }) => {
    await open(page);
    await ask(page, "Long?");
    await expect(page.locator("#chat-turns .answer")).toHaveText("Once upon a time");
    const box = page.getByLabel("Your question");
    // Send emptied the box: the browser's own "required" check stops this one before any submit.
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("#chat-alert")).toHaveText("Still working on your last question.");
    await expect(box).toBeFocused();
    await ask(page, "Next?");
    await expect(page.locator("#chat-alert")).toHaveText("Still working on your last question. Send this one when it's done.");
    await expect(box).toHaveValue("Next?");
    await expect(page.locator("#chat-turns > li")).toHaveCount(1);
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.locator("#chat-alert")).toHaveText("");
    await expect(box).toHaveValue("Next?");
  });

  test("then a human check that needs the visitor says so, and when it runs out of time the question is back and Send works again (FU-966)", async ({ page }) => {
    await open(page, UNSOLVED_TURNSTILE);
    await ask(page, "Who are you?");
    const working = page.locator("#chat-turns .working");
    await expect(working).toHaveText("Checking you're human. Complete the check below the question box.");
    await expect(page.locator("#chat-status")).toHaveText("Checking you're human. Complete the check below the question box.");
    await expect(page.locator("#chat-stop")).toBeVisible();
    await page.evaluate(() => (window as unknown as { __turnstile: Record<string, () => void> }).__turnstile["timeout-callback"]?.());
    await expect(page.locator("#chat-alert")).toHaveText("The check that you're human ran out of time. Press Send to try again.");
    await expect(page.locator("#chat-turns > li")).toHaveCount(0);
    await expect(page.locator("#chat-stop")).toBeHidden();
    await expect(page.getByLabel("Your question")).toHaveValue("Who are you?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("#chat-turns .answer")).toContainText("First paragraph.");
    await expect(page.locator("#chat-alert")).toHaveText("");
  });

  test("then nothing is written to localStorage, sessionStorage or a cookie (acceptance 6, security 5)", async ({ page }) => {
    await open(page);
    await ask(page, "Who are you?");
    await expect(page.locator("#chat-turns article").nth(1)).toHaveAttribute("aria-busy", "false");
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
  });
});
