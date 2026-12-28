// Fermata's forms in a real browser, from a real server (D-266): what a
// browser says about a page's own POST depends on the page's referrer
// policy, and only a browser shows it. Under `no-referrer` it sends
// `Origin: null`, which the same-origin check refuses, so nobody could sign
// in. The page's own headers and markup are served over loopback, because an
// intercepted request doesn't carry the headers the network would.
import { type IncomingHttpHeaders, type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { pageHeaders } from "../../src/domain/pages/headers.ts";
import { renderGrants, renderGrantsSignIn, renderOpenGrants } from "../../src/domain/pages/grants.ts";
import { renderConfirm } from "../../src/domain/pages/confirm.ts";
import { renderConnect } from "../../src/domain/pages/connect.ts";
import { renderConsent, renderSignIn } from "../../src/domain/pages/pages.ts";
import { sameOrigin } from "../../src/domain/sign_in/links.ts";
import { connectAgents, fermataSite } from "../fixtures/a11y-site.ts";

const TOKEN = "t".repeat(43);
const LINK = `/oauth/link/${TOKEN}`;
const SIGN_IN = "/oauth/authorize?state=private-state";

interface Got {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  body: string;
}

/** A loopback server answering each path's HTML with Fermata's page headers, or the ones given; anything else is an empty 404. */
async function serve(pages: (path: string) => string | undefined, headers = pageHeaders(false)): Promise<{ readonly origin: string; readonly got: Got[]; readonly server: Server }> {
  const got: Got[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "";
    const g: Got = { method: req.method ?? "", path, headers: req.headers, body: "" };
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      g.body += chunk;
    });
    // Recorded once the body is in, so a poll on the count sees whole bodies.
    req.on("end", () => got.push(g));
    const html = pages(path);
    res.writeHead(html === undefined ? 404 : 200, headers);
    res.end(html ?? "");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, got, server };
}

const [shell] = fermataSite.samples["/oauth/link/other-browser"];
const [consent] = fermataSite.samples["/oauth/link/consent"];
if (shell === undefined || consent === undefined) throw new Error("the a11y samples hold no shell or consent page");

const GRANTS = "/oauth/grants";
const grantsForm = { action: GRANTS, email: "someone@example.test", linkLifetime: 900, privacyHref: "https://example.test/privacy", purpose: "grants" as const };
const [list] = fermataSite.samples["/oauth/grants/list"];
if (list === undefined) throw new Error("the a11y samples hold no Grants list");

const signIn = (privacyHref: string) => renderSignIn({ ...shell, form: { action: SIGN_IN, email: "someone@example.test", linkLifetime: 900, privacyHref } });

for (const form of [
  { name: "the sign-in form", path: SIGN_IN, html: signIn("https://example.test/privacy"), button: "Send me a Sign-in link" },
  { name: "the consent form", path: LINK, html: renderConsent({ ...consent, action: LINK }), button: /approve/i },
  // FER-0005 (D-325): the Grants page's email form, a Grants link's Open, and sign-out are same-origin POSTs too.
  { name: "the Grants page's email form", path: GRANTS, html: renderGrantsSignIn({ ...shell, form: grantsForm }), button: "Send me a Sign-in link" },
  { name: "a Grants link's Open", path: LINK, html: renderOpenGrants({ ...shell, action: LINK }), button: "Open your connections" },
  { name: "the Grants page's sign-out", path: GRANTS, html: renderGrants(list), button: "Sign out" },
]) {
  test(`given ${form.name}, when a person submits it in a browser, then the POST names this origin, which the same-origin check needs`, async ({ page }) => {
    const site = await serve((path) => (path === form.path ? form.html : undefined));
    try {
      await page.goto(`${site.origin}${form.path}`);
      await page.getByRole("button", { name: form.button }).click();
      await expect.poll(() => site.got.filter((g) => g.method === "POST").length).toBe(1);
      expect(site.got.find((g) => g.method === "POST")?.headers.origin).toBe(site.origin);
    } finally {
      site.server.close();
    }
  });
}

// FER-0005 PR 4a (D-326): the Owner's code step POSTs with this origin and exactly the typed code, pasted as a password manager would.
test("given the Owner's Grants page, when the Owner pastes a code and presses the step's button, then the POST names this origin and carries only the code", async ({ page }) => {
  const [step] = fermataSite.samples["/oauth/grants/owner"];
  if (step === undefined) throw new Error("the a11y samples hold no Owner step");
  const site = await serve((path) => (path === GRANTS ? renderGrants(step) : undefined));
  try {
    await page.goto(`${site.origin}${GRANTS}`);
    await page.getByLabel("Code from your authenticator app or a backup code").fill("123456");
    await page.getByRole("button", { name: "See everyone's connections" }).click();
    await expect.poll(() => site.got.filter((g) => g.method === "POST").length).toBe(1);
    const post = site.got.find((g) => g.method === "POST");
    expect(post?.path).toBe("/oauth/grants/owner");
    expect(post?.headers.origin).toBe(site.origin);
    expect(post?.body).toBe("code=123456");
  } finally {
    site.server.close();
  }
});

// FER-0008 (plan review must-do 1): the held Owner grant's field takes a backup code typed as shown, hyphens and all, with no digit-only keypad.
test("given a held Owner grant's code page, when the Owner types a hyphenated backup code and submits, then the POST names this origin and carries exactly what was typed", async ({ page }) => {
  const [held] = fermataSite.samples["/oauth/owner-grant"];
  if (held === undefined) throw new Error("the a11y samples hold no waiting request");
  const site = await serve((path) => (path === "/oauth/owner-grant" ? renderConnect(held) : undefined));
  // A synthetic code in the backup alphabet, for this test only.
  const typed = ["ABCD", "EFGH", "JKLM", "NPQR"].join("-");
  try {
    await page.goto(`${site.origin}/oauth/owner-grant`);
    const field = page.getByLabel("Code from your authenticator app or a backup code");
    expect(await field.getAttribute("inputmode")).toBeNull();
    await field.pressSequentially(typed);
    await expect(field).toHaveValue(typed);
    await field.press("Enter");
    await expect.poll(() => site.got.filter((g) => g.method === "POST").length).toBe(1);
    const post = site.got.find((g) => g.method === "POST");
    expect(post?.path).toBe("/oauth/owner-grant");
    expect(post?.headers.origin).toBe(site.origin);
    expect(post?.body).toBe(`page=private&shown=fugue%3Awrite&request=${"ab".repeat(32)}&code=${typed}&decision=approve`);
  } finally {
    site.server.close();
  }
});

// FER-0008 PR 4: the Owner's backup form takes a hyphenated backup code or a TOTP code and POSTs it with this origin.
test("given the Owner's verified Grants page, when the Owner types a code into Make new backup codes and submits, then the POST names this origin and carries exactly what was typed", async ({ page }) => {
  const [, everyone] = fermataSite.samples["/oauth/grants/backup-codes"];
  if (everyone === undefined) throw new Error("the a11y samples hold no verified Grants page");
  const site = await serve((path) => (path === GRANTS ? renderGrants(everyone) : undefined));
  // A synthetic code in the backup alphabet, for this test only.
  const typed = ["BCDE", "FGHJ", "KLMN", "PQRS"].join("-");
  try {
    await page.goto(`${site.origin}${GRANTS}`);
    const form = page.getByRole("form", { name: "Make new backup codes" });
    const field = form.getByLabel("Code from your authenticator app or a backup code");
    expect(await field.getAttribute("inputmode")).toBeNull();
    await field.pressSequentially(typed);
    await form.getByRole("button", { name: "Make new backup codes" }).click();
    await expect.poll(() => site.got.filter((g) => g.method === "POST").length).toBe(1);
    const post = site.got.find((g) => g.method === "POST");
    expect(post?.path).toBe("/oauth/grants/backup-codes");
    expect(post?.headers.origin).toBe(site.origin);
    expect(post?.body).toBe(`code=${typed}`);
  } finally {
    site.server.close();
  }
});

// FER-0013 (D-426): the confirm page's code. The same form on a page under no-referrer, as Overture's are, is the one the route must refuse.
const REFERRER_META = '<meta name="referrer" content="strict-origin">';
for (const { policy, headers, drop, passes } of [
  { policy: "Fermata's own headers", headers: pageHeaders(false), drop: "", passes: true },
  { policy: "referrer-policy: no-referrer", headers: { ...pageHeaders(false), "referrer-policy": "no-referrer" }, drop: REFERRER_META, passes: false },
]) {
  test(`security: given the confirm page's form under ${policy}, when the Owner types a code and presses Enter, then the same-origin check ${passes ? "takes" : "refuses"} the POST`, async ({ page }) => {
    const [confirm] = fermataSite.samples["/oauth/confirm"];
    if (confirm === undefined) throw new Error("the a11y samples hold no confirm page");
    const html = renderConfirm(confirm);
    // The page's own meta tag would win over the header, so the other page has to be without it.
    expect(html).toContain(drop);
    const site = await serve((path) => (path === "/oauth/confirm" ? html.replace(drop, "") : undefined), headers);
    try {
      await page.goto(`${site.origin}/oauth/confirm`);
      const field = page.getByLabel("Code from your authenticator app or a backup code");
      await field.fill("123456");
      await field.press("Enter");
      await expect.poll(() => site.got.filter((g) => g.method === "POST").length).toBe(1);
      const post = site.got.find((g) => g.method === "POST");
      expect(post?.path).toBe("/oauth/confirm");
      expect(post?.body).toBe(`c=${confirm.reference}&code=123456`);
      const fetchSite = post?.headers["sec-fetch-site"];
      expect(sameOrigin(site.origin, post?.headers.origin ?? null, typeof fetchSite === "string" ? fetchSite : null)).toBe(passes);
    } finally {
      site.server.close();
    }
  });
}

// FER-0005 PR 3b: revoke needs its confirmation ticked, then POSTs with this origin and exactly the Grant and the confirmation.
test("given the Grants page, when a person ticks a Grant's confirmation and presses Revoke, then the POST names this origin and carries only that Grant", async ({ page }) => {
  const site = await serve((path) => (path === GRANTS ? renderGrants(list) : undefined));
  try {
    await page.goto(`${site.origin}${GRANTS}`);
    const form = page.getByRole("form", { name: "Revoke Fixture Client" });
    await form.getByRole("button", { name: "Revoke" }).click();
    // The required confirmation stops an unticked submit in the browser itself.
    expect(site.got.filter((g) => g.method === "POST")).toHaveLength(0);
    await form.getByRole("checkbox").check();
    await form.getByRole("button", { name: "Revoke" }).click();
    await expect.poll(() => site.got.filter((g) => g.method === "POST").length).toBe(1);
    const post = site.got.find((g) => g.method === "POST");
    expect(post?.path).toBe("/oauth/grants/revoke");
    expect(post?.headers.origin).toBe(site.origin);
    expect(post?.body).toBe("grant=g1&confirm=yes");
  } finally {
    site.server.close();
  }
});

// One path a test, so each browser context leaves the page once, and the wait
// is for the request, not for Elsewhere to show: these pages'
// Cross-Origin-Opener-Policy makes the browser switch page groups on the way
// out, and WebKit sometimes never finishes that switch, or the next page load
// after it, though the answer arrived (FU-1068, WebKit bug 327297).
for (const [holds, path] of [["a Sign-in link's token", LINK], ["an authorization's query", SIGN_IN]] as const) {
  test(`security: given a page whose URL holds ${holds}, when the browser asks for anything from it, then no Referer carries the token or the query`, async ({ page }) => {
    const other = await serve(() => "<!DOCTYPE html><title>Elsewhere</title>");
    // The pages link only to https, so the elsewhere server's loopback address goes in after rendering.
    const site = await serve((p) => (p === path ? signIn("https://example.test/privacy").replace("https://example.test/privacy", `${other.origin}/privacy`) : undefined));
    const away = () => other.got.filter((g) => g.path === "/privacy");
    try {
      await page.goto(`${site.origin}${path}`);
      await page.getByRole("link", { name: "the privacy note" }).click();
      await expect.poll(() => away().length).toBe(1);
      for (const g of [...away(), ...site.got]) expect([undefined, `${site.origin}/`], g.path).toContain(g.headers.referer);
    } finally {
      site.server.close();
      other.server.close();
    }
  });
}

// FER-0026 (D-464, D-123): the Owner's one screen by keyboard alone. The browser never stops the form, our own error takes focus, and Enter in the field connects.
test("given the Owner's screen, when Connect is pressed without a code and then a code is typed and Enter pressed, then each POST says the page, the Scopes it showed, the code and approve", async ({ page }) => {
  const SHOWN = new URLSearchParams({ s: connectAgents.scopes.join(" ") }).toString().slice(2);
  let shown = renderConnect({ ...connectAgents, action: LINK });
  const site = await serve((path) => (path === LINK ? shown : undefined));
  const posts = () => site.got.filter((g) => g.method === "POST");
  try {
    await page.goto(`${site.origin}${LINK}`);
    shown = renderConnect({ ...connectAgents, action: LINK, problem: "code-missing" });
    await page.getByRole("button", { name: "Connect" }).press("Enter");
    await expect.poll(() => posts().length).toBe(1);
    expect(posts()[0]?.body).toBe(`page=agents&shown=${SHOWN}&code=&decision=approve`);
    expect(posts()[0]?.headers.origin).toBe(site.origin);

    await expect(page.locator(".error-summary")).toBeFocused();
    const field = page.getByLabel("Code from your authenticator app or a backup code");
    await page.getByRole("link", { name: "Enter a code from your authenticator app, or a backup code" }).press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    // In WebKit a field that a link gave focus takes no keys until it is left and entered again (FU-1075).
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(field).toBeFocused();
    await page.keyboard.type("123456");
    await expect(field).toHaveValue("123456");
    await field.press("Enter");
    await expect.poll(() => posts().length).toBe(2);
    expect(posts()[1]?.body).toBe(`page=agents&shown=${SHOWN}&code=123456&decision=approve`);
    // The answer to the POST is this page again; its load is waited for, or the next navigation would be cut short.
    await expect(field).toHaveValue("");
    await page.waitForLoadState();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.poll(() => posts().length).toBe(3);
    expect(posts()[2]?.body).toContain("decision=deny");
  } finally {
    site.server.close();
  }
});
