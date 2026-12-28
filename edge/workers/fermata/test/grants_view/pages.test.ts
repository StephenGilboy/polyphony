// FER-0005 PR 1: the Grants page's renderers (D-123, D-261, D-325).
// Acceptance 1, 4 and 5 as rendered markup, security 4 (escaping). The
// browser checks (axe, keyboard, the status taking focus, real submits)
// are the a11y step's and PR 3's.
import { ASSET_MANIFEST } from "@polyphony/site-shell";
import { describe, expect, it } from "vitest";
import type { GrantRow } from "../../src/domain/grants_view/grants_view.ts";
import { base32, otpauthUri } from "../../src/domain/owner_grant/enrolment.ts";
import { setupQr } from "../../src/shell/grants_view/qr.ts";
import { type AuthenticatorPanel, dateInWords, isoUtc, renderAuthenticatorDone, renderAuthenticatorSetup, renderBackupCodes, renderForgotten, renderGrants, renderGrantsCheckInbox, renderGrantsSignIn, renderOpenGrants } from "../../src/domain/pages/grants.ts";
import { assetsFrom } from "../../src/domain/pages/pages.ts";
import { HTML_ROUTES, pageRegistry } from "../../src/domain/pages/registry.ts";

const shell = { siteName: "Example Site", assets: assetsFrom(ASSET_MANIFEST) };
const NOW = 1_800_000_000;
const form = { action: "/oauth/grants", email: "", linkLifetime: 900, privacyHref: "https://example.test/privacy", purpose: "grants" as const, turnstileSitekey: "sitekey-fixture" };
const active: GrantRow = { grantId: "g1", client: "Fixture Client", scopes: ["echo:read", "tonic:read"], grantedAt: NOW - 86_400, expiresAt: NOW + 86_400, lastUsedAt: NOW - 60, state: "active", endedAt: null };
const page = (rows: readonly GrantRow[], status: Parameters<typeof renderGrants>[0]["status"] = null, more = false) => renderGrants({ ...shell, rows, status, more });

describe("given a Visitor without a Grants session, when the Grants page's sign-in renders (D-325)", () => {
  it("then the form posts to /oauth/grants, the widget sends the grants action, and the page says a link from another site shows this form", () => {
    const html = renderGrantsSignIn({ ...shell, form });
    expect(html).toContain("<h1>See your connections</h1>");
    expect(html).toContain('<form method="post" action="/oauth/grants" novalidate>');
    expect(html).toContain('data-action="grants"');
    expect(html).toContain("opens your connections");
    expect(html).toContain("Following a link from another site shows this form again");
  });

  it("then the check-inbox page says the link opens the connections page, not an app", () => {
    const html = renderGrantsCheckInbox({ ...shell, linkLifetime: 900 });
    expect(html).toContain("<p role=\"status\">If that address can receive mail, a Sign-in link to your connections is on its way.");
    expect(html).not.toContain("go back to your app");
  });

  it("then a Grants link's page has one Open button posting decision=open to the link (purpose binding)", () => {
    const html = renderOpenGrants({ ...shell, action: "/oauth/link/abc" });
    expect(html).toContain('<form method="post" action="/oauth/link/abc">');
    expect(html).toContain('<button class="button" type="submit" name="decision" value="open">Open your connections</button>');
    expect(html).not.toContain('value="approve"');
  });
});

describe("given a Visitor's Grants, when the page renders (acceptance 1 and 5)", () => {
  it("then each Grant is a panel naming its client, Scopes, when it was granted, expires and was last used", () => {
    const html = page([active]);
    expect(html).toContain('<article class="panel" aria-labelledby="grant-1">');
    expect(html).toContain('<h2 id="grant-1">Fixture Client</h2>');
    expect(html).toContain("<dt>Status</dt>\n<dd>Active</dd>");
    expect(html).toContain("<li><code>echo:read</code></li>\n<li><code>tonic:read</code></li>");
    expect(html).toContain(`<dt>Connected</dt>\n<dd><time datetime="${isoUtc(NOW - 86_400)}">${dateInWords(NOW - 86_400)}</time></dd>`);
    expect(html).toContain("<dt>Expires</dt>");
    expect(html).toContain("<dt>Last used</dt>");
  });

  it("then a Grant for the Owner's agents says so under its Scopes, and no other does (FER-0017)", () => {
    expect(page([{ ...active, forAgents: true }])).toContain("</ul>\n<p>For your agents: can write drafts for your blog, and publish there once the app says you agreed</p></dd>");
    for (const row of [active, { ...active, forAgents: false }]) expect(page([row])).not.toContain("For your agents");
  });

  it("then an active Grant's revoke is a native form with the Grant id, a labelled required confirmation and a Revoke button, no script (D-123)", () => {
    const html = page([active]);
    expect(html).toContain('<form method="post" action="/oauth/grants/revoke" aria-label="Revoke Fixture Client">');
    expect(html).toContain('<input type="hidden" name="grant" value="g1">');
    expect(html).toContain('<fieldset class="field">\n<legend>Revoke Fixture Client</legend>');
    expect(html).toContain('<label for="confirm-1">Yes, revoke Fixture Client (required)</label>');
    expect(html).toContain('<input id="confirm-1" name="confirm" type="checkbox" value="yes" required>');
    expect(html).toContain('<button class="button" type="submit">Revoke</button>');
    expect(html).not.toMatch(/<script>|onclick|onsubmit/);
  });

  it("then a never-used Grant says Never, and the page has a sign-out form", () => {
    const html = page([{ ...active, lastUsedAt: null }]);
    expect(html).toContain("<dt>Last used</dt>\n<dd>Never</dd>");
    expect(html).toContain('<form method="post" action="/oauth/grants/sign-out" aria-label="Sign out">');
  });

  it("then no Grants says so, and more than the first page says only the first are shown", () => {
    expect(page([])).toContain("You have no connections.");
    expect(page([active], null, true)).toContain("Only your first 100 connections are shown.");
  });
});

describe("given a Grant that ended, when the page lists it (acceptance 4)", () => {
  it("then it says how it ended when the Audit log records it, a neutral Ended otherwise, and offers no revoke", () => {
    const at = NOW - 300;
    const html = page([
      { ...active, grantId: "r", state: "revoked", endedAt: at },
      { ...active, grantId: "o", state: "revoked_by_owner", endedAt: at },
      { ...active, grantId: "e", state: "expired", endedAt: at },
      { ...active, grantId: "n", state: "ended", endedAt: null, expiresAt: null },
    ]);
    expect(html).toContain(`<dd>Revoked on ${dateInWords(at)}</dd>`);
    expect(html).toContain(`<dd>Revoked by the site owner on ${dateInWords(at)}</dd>`);
    expect(html).toContain(`<dd>Expired on ${dateInWords(at)}</dd>`);
    expect(html).toContain("<dd>Ended</dd>");
    expect(html).not.toContain('action="/oauth/grants/revoke"');
  });
});

describe("given a status, when the page renders (acceptance 5)", () => {
  it("then it is a status that takes focus on load and says what was revoked, or why nothing was", () => {
    expect(page([], { kind: "revoked", client: "Fixture Client" })).toContain('<p class="status" role="status" tabindex="-1" autofocus>Revoked Fixture Client. It can no longer use your connection.</p>');
    expect(page([], { kind: "nothing" })).toContain('autofocus>Nothing was revoked.</p>');
    expect(page([], { kind: "failed" })).toContain("autofocus>We couldn&#39;t revoke that. Try again.</p>");
    expect(page([], null)).not.toContain("autofocus");
  });
});

describe("security: given values from a client or the Audit log, when the page renders (security 4)", () => {
  it("then client names, Scopes and Grant ids are escaped text", () => {
    const evil = '<script>x()</script>"onmouseover="y‮';
    const html = page([{ ...active, grantId: evil, client: evil, scopes: [evil] }], { kind: "revoked", client: evil });
    expect(html).not.toContain("<script>x()");
    expect(html).not.toContain('"onmouseover="');
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("given the page registry (D-121)", () => {
  it("then it names the Grants pages beside the sign-in pages, each once", () => {
    expect(pageRegistry.map((p) => p.path)).toEqual(HTML_ROUTES);
    for (const path of ["/oauth/grants", "/oauth/grants/sent", "/oauth/grants/list", "/oauth/grants/owner", "/oauth/grants/backup-codes", "/oauth/grants/backup-codes/shown", "/oauth/link/open-grants"]) expect(HTML_ROUTES).toContain(path);
    expect(new Set(HTML_ROUTES).size).toBe(23);
  });

  it("then dates read in words in UTC, and as ISO times, the same as the platform's calendar", () => {
    expect(dateInWords(Date.UTC(2026, 11, 12, 17, 5) / 1000)).toBe("12 December 2026 at 17:05 UTC");
    for (const t of [0, 951_782_400, 1_709_164_800, 1_800_000_000, 4_102_444_799, 1_234_567_890]) {
      expect(isoUtc(t)).toBe(new Date(t * 1000).toISOString().replace(".000Z", "Z"));
    }
  });
});

describe("given the Owner's Grants page (FER-0005 PR 4a, D-326)", () => {
  const owner = (o: NonNullable<Parameters<typeof renderGrants>[0]["owner"]>) => renderGrants({ ...shell, rows: [active], status: null, more: false, owner: o });

  it("then it says what a code does for the Owner's own pages, only where they are open (FER-0013)", () => {
    const step = (state: "signed_in" | "signed_out" | "lockdown") => owner({ kind: "step", pages: { state, life: 43_200 } });
    expect(step("signed_out")).toContain("The code also signs you in to your own pages in this browser, for 12 hours at most.");
    expect(step("lockdown")).toContain("Lockdown is on, so the code doesn't open your own pages.");
    const all = (state: "signed_in" | "signed_out" | "lockdown") => owner({ kind: "all", others: [], more: false, pages: { state, life: 43_200 } });
    expect(all("signed_in")).toContain("for 12 hours at most, or until you haven't used them for an hour.");
    expect(all("lockdown")).toContain("Lockdown is on, so your own pages stay closed.");
    expect(all("signed_out")).toContain("Enter a code to open your own pages in this browser, for 12 hours at most.");
    for (const html of [all("signed_in"), all("lockdown"), step("signed_out")]) expect(html).not.toContain("own-pages-code");
    for (const html of [owner({ kind: "all", others: [], more: false }), owner({ kind: "step" })]) expect(html).not.toContain("own pages");
  });

  it("then a verified page not signed in to them has a named form with one labelled code field, and a wrong code's error names that field (FER-0013)", () => {
    const later = (o: { error?: "refused" | "locked"; typed?: string }) => owner({ kind: "all", others: [], more: false, backup: { live: true, unspent: 2 }, pages: { state: "signed_out", life: 43_200, ...o } });
    expect(later({})).toContain('<form method="post" action="/oauth/grants/owner" novalidate aria-label="Sign in to your own pages">');
    expect(later({})).toContain('<label for="own-pages-code">Code from your authenticator app or a backup code</label>');
    const wrong = later({ error: "refused", typed: '"><b>' });
    expect(wrong).toContain('<a href="#own-pages-code">');
    expect(wrong).toContain('value="&quot;&gt;&lt;b&gt;"');
    expect(wrong).toContain("<title>Error: ");
  });

  it("before the code step, then a named form posts one labelled code field to /oauth/grants/owner, with no digit-only keypad", () => {
    const html = owner({ kind: "step" });
    expect(html).toContain('<form method="post" action="/oauth/grants/owner" novalidate aria-label="Confirm with your authenticator">');
    expect(html).toContain('<input id="owner-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false" aria-describedby="owner-code-hint">');
    expect(html).not.toContain("inputmode");
    expect(html).not.toContain("error-summary");
  });

  it("after a wrong code, then an error summary takes focus and names the field, the title says Error, and what was typed stays (D-123)", () => {
    const html = owner({ kind: "step", error: "refused", typed: "12 34" });
    expect(html).toContain("<title>Error: Your connections, site owner - Example Site</title>");
    expect(html).toContain("<h1>Your connections</h1>");
    expect(html).toContain('<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">');
    expect(html).toContain('<li><a href="#owner-code">');
    expect(html).toContain('value="12 34"');
    expect(html).toContain('aria-describedby="owner-code-hint owner-code-error" aria-invalid="true"');
  });

  it("after the code step, then each other Subject's Grants are under its email, each active one with its own named revoke form, and no code field (PR 4b)", () => {
    const html = owner({ kind: "all", others: [{ email: "someone@example.test", rows: [active], more: false }], more: false });
    expect(html).toContain("<title>Your connections and everyone else&#39;s - Example Site</title>");
    expect(html).toContain('<h3 id="subject-1">someone@example.test</h3>');
    expect(html).toContain('<h4 id="subject-1-grant-1">Fixture Client</h4>');
    expect(html.match(/action="\/oauth\/grants\/revoke"/g)).toHaveLength(2);
    expect(html).toContain('<form method="post" action="/oauth/grants/revoke" aria-label="Revoke Fixture Client for someone@example.test">');
    expect(html).toContain('<input id="confirm-subject-1-grant-1" name="confirm" type="checkbox" value="yes" required>');
    expect(html).toContain('<label for="confirm-subject-1-grant-1">Yes, revoke Fixture Client for someone@example.test (required)</label>');
    // The form carries the Grant id only: no Subject id reaches the page.
    expect(html.match(/<input type="hidden"[^>]*>/g)).toEqual(['<input type="hidden" name="grant" value="g1">', '<input type="hidden" name="grant" value="g1">']);
    expect(html).not.toContain("owner-code");
  });

  it("after the Owner revoked another Subject's Grant, then the status names the client and that Subject's email", () => {
    const html = renderGrants({ ...shell, rows: [], status: { kind: "revoked", client: "Fixture Client", email: "someone@example.test" }, more: false });
    expect(html).toContain('<p class="status" role="status" tabindex="-1" autofocus>Revoked Fixture Client for someone@example.test. It can no longer use their connection.</p>');
  });

  it("security: then emails and typed codes are escaped text", () => {
    const evil = '<script>x()</script>"onmouseover="y';
    expect(owner({ kind: "step", error: "refused", typed: evil })).not.toContain('"onmouseover="');
    const all = owner({ kind: "all", others: [{ email: evil, rows: [], more: false }], more: true });
    expect(all).not.toContain("<script>x()");
    expect(all).toContain("Only the first 20 people are shown.");
  });
});

describe("given the Owner's backup codes (FER-0008 PR 4, D-36)", () => {
  const all = (backup: { live: boolean; unspent: number; size?: number; error?: "refused" | "locked"; typed?: string }) =>
    renderGrants({ ...shell, rows: [], status: null, more: false, owner: { kind: "all", others: [], more: false, backup } });

  it("with no set, then the section says so and a named form posts one labelled code field to /oauth/grants/backup-codes", () => {
    const html = all({ live: false, unspent: 0 });
    expect(html).toContain('<h2 id="backup">Backup codes</h2>');
    expect(html).toContain("You have no backup codes yet.");
    expect(html).toContain('<form method="post" action="/oauth/grants/backup-codes" novalidate aria-label="Make new backup codes">');
    expect(html).toContain('<input id="backup-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false" aria-describedby="backup-code-hint">');
    expect(html).toContain('<button class="button" type="submit">Make new backup codes</button>');
  });

  it("then it counts what is left, and under three asks for a new set soon", () => {
    expect(all({ live: true, unspent: 10 })).toContain("10 backup codes left.");
    expect(all({ live: true, unspent: 10 })).not.toContain("soon");
    expect(all({ live: true, unspent: 1 })).toContain("1 backup code left. Make a new set soon");
    expect(all({ live: true, unspent: 0 })).toContain("No backup codes left. Make a new set soon");
  });

  it("Given a backup code was used, when the Owner next opens the Grants page, then it says how many are left and offers a new set (FER-0012 PR 3)", () => {
    expect(all({ live: true, unspent: 9, size: 10 })).toContain("9 backup codes left. You have used 1 since this set was made: make a new set below to replace it.");
    expect(all({ live: true, unspent: 4, size: 10 })).toContain("4 backup codes left. You have used 6 since this set was made: make a new set below to replace them.");
    expect(all({ live: true, unspent: 2 })).toContain("2 backup codes left. Make a new set soon, before they run out.");
    expect(all({ live: true, unspent: 10, size: 10 })).not.toContain("You have used");
    expect(all({ live: true, unspent: 9 })).not.toContain("You have used");
  });

  it("after a wrong code, then the error summary names the backup field, the title says Error, and what was typed stays (D-123)", () => {
    const html = all({ live: true, unspent: 4, error: "refused", typed: "abcd" });
    expect(html).toMatch(/<title>Error: /);
    expect(html).toContain('<li><a href="#backup-code">');
    expect(html).toContain('value="abcd"');
    expect(html).toContain('aria-describedby="backup-code-hint backup-code-error" aria-invalid="true"');
  });

  it("then the new set is shown once as a list, with what to do and a way back", () => {
    const codes = ["ABCD-EFGH-JKLM-NPQR", "BCDE-FGHJ-KLMN-PQRS"];
    const html = renderBackupCodes({ ...shell, codes });
    expect(html).toContain("<title>Your new backup codes - Example Site</title>");
    expect(html).toContain("<h1>Your new backup codes</h1>");
    expect(html).toContain('<ol class="backup-codes">\n<li><code>ABCD-EFGH-JKLM-NPQR</code></li>\n<li><code>BCDE-FGHJ-KLMN-PQRS</code></li>\n</ol>');
    expect(html).toContain("Keep these offline. Each works once. The old ones no longer work.");
    expect(html).toContain('<form method="get" action="/oauth/grants" aria-label="Back to your connections">');
  });

  it("security: then typed codes and shown codes are escaped text", () => {
    const evil = '<script>x()</script>"onmouseover="y';
    expect(all({ live: true, unspent: 1, error: "refused", typed: evil })).not.toContain('"onmouseover="');
    expect(renderBackupCodes({ ...shell, codes: [evil] })).not.toContain("<script>x()");
  });
});

// FER-0010 PR 3: Forget me on the Grants page, and its done page.
describe("given a Visitor's Grants page, when it renders (Forget me)", () => {
  it("then a named Forget me section says what goes and what stays, with a required confirmation and a form posting to /oauth/grants/forget", () => {
    const html = page([active]);
    expect(html).toContain('<section class="panel" aria-labelledby="forget-me">');
    expect(html).toContain('<h2 id="forget-me">Forget me</h2>');
    expect(html).toContain('<form method="post" action="/oauth/grants/forget" aria-label="Forget me">');
    expect(html).toContain('<input id="forget-confirm" name="confirm" type="checkbox" value="yes" required>');
    expect(html).toContain('<label for="forget-confirm">Yes, revoke every connection and delete my email address (required)</label>');
    expect(html).toContain("Every connection is revoked");
    expect(html).toContain("The Audit log keeps");
    expect(html.indexOf('id="forget-me"')).toBeLessThan(html.indexOf('aria-label="Sign out"'));
  });

  it("then the Owner's page says Forget me doesn't erase the site owner, with no form", () => {
    const html = renderGrants({ ...shell, rows: [], status: null, more: false, forget: "owner" });
    expect(html).toContain('<h2 id="forget-me">Forget me</h2>');
    expect(html).toContain("Forget me doesn&#39;t erase the site owner.");
    expect(html).not.toContain('action="/oauth/grants/forget"');
  });

  it("then its statuses take focus and say nothing was deleted", () => {
    expect(page([], { kind: "forget", state: "unconfirmed" })).toContain('autofocus>Nothing was deleted. Tick the box to confirm Forget me.</p>');
    expect(page([], { kind: "forget", state: "owner" })).toContain("autofocus>Nothing was deleted. Forget me doesn&#39;t erase the site owner.</p>");
  });
});

describe("given Forget me ran, when the done page renders", () => {
  it("then it says the connections were revoked and the address deleted, what the Audit log keeps, and offers no list or sign-out", () => {
    const html = renderForgotten(shell);
    expect(html).toContain("<title>You&#39;re forgotten");
    expect(html).toContain('role="status"');
    expect(html).toContain("Every connection you made is revoked");
    expect(html).toContain("The Audit log keeps");
    expect(html).not.toContain("Sign out");
    expect(html).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[a-z]/);
  });
});

describe("given the Owner's authenticator (FER-0012, D-374)", () => {
  const all = (authenticator: AuthenticatorPanel) => renderGrants({ ...shell, rows: [], status: null, more: false, owner: { kind: "all", others: [], more: false, authenticator } });

  it("with the setup script's, then the panel says the first-run text and a named form posts one labelled code field", () => {
    const html = all({ source: "deploy", since: null });
    expect(html).toContain('<h2 id="authenticator">Authenticator</h2>');
    expect(html).toContain("<p>Your authenticator is the one the setup script gave you. If you lose it, sign in, enter a backup code below and set up a new one here.</p>");
    expect(html).toContain('<form method="post" action="/oauth/grants/authenticator" novalidate aria-label="Set up a new authenticator">');
    expect(html).toContain('<input id="authenticator-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false" aria-describedby="authenticator-code-hint">');
  });

  it("with one set up here, then it says when", () => {
    expect(all({ source: "stored", since: 1_797_000_000 })).toContain("<p>Your authenticator was set up here on 11 December 2026 at 14:40 UTC.</p>");
  });

  it("after an expired setup, unavailable, or a wrong code, then it says so (D-123)", () => {
    expect(all({ source: "deploy", since: null, notice: "expired" })).toContain("That setup took longer than 10 minutes and was cancelled. Start again with a new code.");
    expect(all({ source: "deploy", since: null, notice: "unavailable" })).toContain("Setting up a new authenticator isn&#39;t available right now.");
    const html = all({ source: "deploy", since: null, error: "refused", typed: "12" });
    expect(html).toMatch(/<title>Error: /);
    expect(html).toContain('<li><a href="#authenticator-code">');
    expect(html).toContain('aria-describedby="authenticator-code-hint authenticator-code-error" aria-invalid="true"');
  });

  it("then the setup page shows the key grouped, its QR and otpauth link, and the confirm form; without the key, only the form", () => {
    const secret = "A".repeat(32);
    const html = renderAuthenticatorSetup({ ...shell, secret, qr: setupQr("Example Site", secret) });
    expect(html).toContain("Setup key: <code>AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA</code>");
    expect(html).toContain(`otpauth://totp/Example%20Site:Owner?secret=${secret}&amp;issuer=Example%20Site`);
    expect(html).toContain('<svg role="img" aria-label="QR code for your authenticator app"');
    expect(html).toContain('<form method="post" action="/oauth/grants/authenticator/confirm" novalidate aria-label="Confirm your new authenticator">');
    const again = renderAuthenticatorSetup({ ...shell, error: "refused" });
    expect(again).not.toContain("<svg");
    expect(again).not.toContain("Setup key");
    expect(again).toContain('<li><a href="#confirm-code">');
  });

  it("then a refused confirm keeps what was typed in the field, escaped (D-123, FU-803)", () => {
    expect(renderAuthenticatorSetup({ ...shell, error: "refused", typed: "123 456" })).toContain('id="confirm-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" value="123 456"');
    expect(renderAuthenticatorSetup({ ...shell, error: "refused", typed: '"onmouseover="x' })).not.toContain('"onmouseover="');
    expect(renderAuthenticatorSetup({ ...shell })).not.toContain("value=");
  });

  it("then the done page says the old one stopped, with the new backup codes only when a set was made", () => {
    expect(renderAuthenticatorDone({ ...shell })).toContain("Your new authenticator is set up. Codes from the old one no longer work.");
    expect(renderAuthenticatorDone({ ...shell })).not.toContain("backup-codes");
    const html = renderAuthenticatorDone({ ...shell, codes: ["ABCD-EFGH-JKLM-NPQR"] });
    expect(html).toContain("The old backup codes no longer work.");
    expect(html).toContain("<li><code>ABCD-EFGH-JKLM-NPQR</code></li>");
  });

  it("then base32 and the otpauth URI match RFC 4648 and the Key URI format", () => {
    expect(base32(new TextEncoder().encode("foobar"))).toBe("MZXW6YTBOI");
    expect(base32(new Uint8Array(20))).toBe("A".repeat(32));
    expect(otpauthUri("A & B", "ABC")).toBe("otpauth://totp/A%20%26%20B:Owner?secret=ABC&issuer=A%20%26%20B&algorithm=SHA1&digits=6&period=30");
  });
});
