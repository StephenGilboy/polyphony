// FER-0019 PR 3 (D-441), in a real browser: Overture is taken over, and holds
// one captured Owner code, the Owner's live session, a service worker at the
// root, error reports on, and an open tab. The Owner opens the mail and the
// connections page, and doesn't type the code. Nothing can be made.
//
// The controls come first, because a test that doesn't attack also passes:
// an address with a secret in it must leak both ways, and so must a code the
// Owner does type, which is the risk D-441 accepts.
import { type Browser, type BrowserContext, chromium, expect, test } from "@playwright/test";
import { GRANTS_COOKIE } from "../../src/domain/grants_view/grants_view.ts";
import { LINK, ownerCode, takenOverSite } from "./site.ts";

type Site = Awaited<ReturnType<typeof takenOverSite>>;
let site: Site;
let browser: Browser;

test.beforeAll(async ({ launchOptions, channel }) => {
  site = await takenOverSite();
  browser = await chromium.launch({ ...launchOptions, ...(channel === undefined ? {} : { channel }), args: site.args });
});
test.afterAll(async () => {
  await browser?.close();
  await site?.close();
});

/** The Owner's browser with an Overture tab open, its worker in place and its reports asked for. */
async function ownersBrowser(session: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addCookies([{ name: GRANTS_COOKIE, value: session, url: site.origin, secure: true, httpOnly: true, sameSite: "Strict" }]);
  const overture = await context.newPage();
  await overture.goto(`${site.origin}/`);
  await expect(overture.locator("#state")).toHaveText("in place");
  await overture.reload();
  await expect.poll(() => overture.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  return context;
}

const everything = () => [...site.taken.worker, ...site.taken.reports].join("\n");
const reported = (path: string) => site.taken.reports.some((r) => r.includes(`${site.origin}${path}`));
const made = async () => (await site.rows("SELECT enrolment_id AS id FROM owner_totp_enrolments UNION ALL SELECT set_id FROM owner_backup_sets")).length;
const codeIn = (text: string) => /^ {2}Code: ([A-Z2-7]{4}-[A-Z2-7]{4})$/m.exec(text)?.[1] ?? "";

test("control: given an address that holds a secret, when the Owner only opens it, then the service worker and the error reports each hand it over", async () => {
  const context = await ownersBrowser(await site.session());
  const page = await context.newPage();
  await page.goto(`${site.origin}${LINK}SECRET-IN-ADDRESS`);
  await expect.poll(() => site.taken.worker.some((w) => w.includes("SECRET-IN-ADDRESS"))).toBe(true);
  await expect.poll(() => reported(`${LINK}SECRET-IN-ADDRESS`), { timeout: 60_000 }).toBe(true);
  await context.close();
});

// Each purpose spends its own time step.
for (const [i, [purpose, path, heading]] of ([
  ["authenticator", "/oauth/grants/authenticator", "a new authenticator"],
  ["backup_codes", "/oauth/grants/backup-codes", "new backup codes"],
] as const).entries()) {
  test(`security: given a taken-over Overture with a captured Owner code, the live session, a service worker and error reports on, when the Owner opens the mail and the connections page but doesn't type the code, then ${heading} can't be made`, async () => {
    const before = await made();
    const session = await site.session();
    const captured = ownerCode(i);
    expect((await site.attack(path, session, { code: captured })).status).toBe(303);
    const mail = (await site.mails()).at(-1)?.text ?? "";
    const code = codeIn(mail);
    expect(code).not.toBe("");
    site.taken.worker.length = 0;
    site.taken.reports.length = 0;

    const context = await ownersBrowser(session);
    // The mail, in the same browser: text, with nothing in it to open.
    const inbox = await context.newPage();
    await inbox.setContent(`<pre></pre>`);
    await inbox.locator("pre").evaluate((e, text) => void (e.textContent = text), mail);
    expect(mail).not.toMatch(/https?:|www\./);
    const page = await context.newPage();
    await page.goto(`${site.origin}/oauth/grants`);
    await expect(page.getByRole("heading", { name: "Enter the code we emailed you" })).toBeVisible();
    await expect(page.getByText(`You asked for ${heading}.`)).toBeVisible();
    // Send it again, too: another code goes out, and its answer passes the worker.
    await page.getByRole("button", { name: "Send it again" }).click();
    await expect(page.getByText("You have used 2 of 3 emails.")).toBeVisible();
    const second = codeIn((await site.mails()).at(-1)?.text ?? "");
    expect(second).not.toBe(code);

    // The attack ran: the worker read the page, and the browser reported it.
    await expect.poll(() => site.taken.worker.some((w) => w.includes("Enter the code we emailed you"))).toBe(true);
    await expect.poll(() => reported("/oauth/grants"), { timeout: 60_000 }).toBe(true);
    for (const c of [code, second]) for (const form of [c, c.replace("-", "")]) expect(everything().toUpperCase()).not.toContain(form);

    // And with everything it holds, tried from its own server, it makes nothing.
    const holds = [...new Set([captured, ...(everything().match(/\b[A-Z2-7]{4}-?[A-Z2-7]{4}\b/g) ?? [])])];
    // At most four tries, so the fifth is left for the Owner's own below.
    for (const c of holds.slice(0, 4)) expect((await site.attack("/oauth/grants/inbox-code", session, { purpose, code: c })).status).toBe(400);
    expect((await site.attack(path, session, { code: captured })).status).toBe(400);
    expect((await site.attack("/oauth/grants/authenticator/confirm", session, { code: captured })).status).not.toBe(200);
    expect(await made()).toBe(before);

    // The second control, and the risk D-441 accepts: once the Owner types it, the worker has it.
    await page.reload();
    await page.getByLabel("Code from the email").fill(second);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect.poll(() => site.taken.worker.some((w) => w.includes(second))).toBe(true);
    await expect.poll(made).toBe(before + 1);
    await context.close();
  });
}
