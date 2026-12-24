// FER-0003 PR 1: Fermata's sign-in pages as pure renderers (D-86, D-87,
// D-123, D-261). Acceptance 3 (render), 7 and 8; security lines for what
// reaches a page. The browser checks (axe, keyboard, reflow, the error
// summary taking focus) are the a11y step's, in test/a11y/.
import { ASSET_MANIFEST, SHELL_CLASSES } from "@polyphony/site-shell";
import { describe, expect, it } from "vitest";
import { type ClientIdentity, clientIdentity } from "../../src/domain/oauth/client_identity.ts";
import { CSP, TURNSTILE_CSP, pageHeaders } from "../../src/domain/pages/headers.ts";
import { oauthPath } from "../../src/domain/pages/escape.ts";
import { HTML_ROUTES, pageRegistry } from "../../src/domain/pages/registry.ts";
import { renderGrants, renderGrantsCheckInbox, renderGrantsSignIn, renderOpenGrants } from "../../src/domain/pages/grants.ts";
import { renderOwnerCode, renderOwnerEnded, renderOwnerWaiting } from "../../src/domain/pages/owner_code.ts";
import { TURNSTILE_SCRIPT, assetsFrom, lifetimeInWords, renderCheckInbox, renderConsent, renderExpired, renderOtherBrowser, renderSignIn, renderStartAgain, renderUsed } from "../../src/domain/pages/pages.ts";

const shell = { siteName: "Example Site", assets: assetsFrom(ASSET_MANIFEST) };
const form = { action: "/oauth/authorize?client_id=c&state=s", email: "", linkLifetime: 900, privacyHref: "https://example.test/privacy" };
const WEBSITE = clientIdentity("https://client.example.test/client.json", "client.example.test");
const ALL = [
  renderSignIn({ ...shell, form }),
  renderSignIn({ ...shell, form: { ...form, email: "typed", error: "email-invalid" } }),
  renderCheckInbox({ ...shell, linkLifetime: 900 }),
  renderConsent({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["echo:read"], action: "/oauth/link/abc" }),
  renderUsed({ ...shell, form }),
  renderExpired({ ...shell, form }),
  renderOtherBrowser(shell),
  renderStartAgain(shell),
  // FER-0005: the Grants pages meet the same shell, CSP and referrer rules.
  renderGrantsSignIn({ ...shell, form: { ...form, action: "/oauth/grants", purpose: "grants" } }),
  renderGrantsCheckInbox({ ...shell, linkLifetime: 900 }),
  renderOpenGrants({ ...shell, action: "/oauth/link/abc" }),
  renderGrants({
    ...shell,
    rows: [{ grantId: "g1", client: "Fixture Client", scopes: ["echo:read"], grantedAt: 1_800_000_000, expiresAt: 1_800_086_400, lastUsedAt: null, state: "active", endedAt: null }],
    status: { kind: "nothing" },
    more: true,
  }),
  // FER-0007: the Owner code pages and the consent screen that leads to one.
  renderConsent({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], action: "/oauth/link/abc", ownerCode: true }),
  renderOwnerCode({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], lifetime: 600 }),
  renderOwnerCode({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], lifetime: 600, error: "refused", typed: "12" }),
  renderOwnerCode({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], lifetime: 600, error: "locked" }),
  renderOwnerWaiting({ ...shell, lifetime: 600 }),
  renderOwnerEnded({ ...shell, reason: "denied" }),
  renderOwnerEnded({ ...shell, reason: "expired" }),
  renderOwnerEnded({ ...shell, reason: "gone" }),
];

describe("given a client starts an authorization, when the sign-in page renders", () => {
  it("then it has a native, labelled email field with autocomplete email, says how long a Sign-in link lasts, and links the privacy note", () => {
    const page = renderSignIn({ ...shell, form });
    expect(page).toContain('<label for="email">Email address</label>');
    expect(page).toMatch(/<input id="email" name="email" type="email" autocomplete="email"[^>]*aria-describedby="email-hint"/);
    expect(page).toContain("for 15 minutes");
    expect(page).toContain('<a href="https://example.test/privacy">the privacy note</a>');
    expect(page).toContain('method="post" action="/oauth/authorize?client_id=c&amp;state=s"');
  });

  it("then a refused email shows a summary that takes focus and names the field, and keeps what was typed", () => {
    const page = renderSignIn({ ...shell, form: { ...form, email: "not-quite", error: "email-invalid" } });
    expect(page).toMatch(/<div class="error-summary" tabindex="-1" autofocus[^>]*>/);
    expect(page).toContain('<a href="#email">Enter an email address like name@example.com</a>');
    expect(page).toContain('value="not-quite"');
    expect(page).toContain('aria-invalid="true"');
    expect(page).toContain('aria-describedby="email-hint email-error"');
    expect(page).toContain("<title>Error: Sign in - Example Site</title>");
    expect(page).toContain('<p class="error" id="email-error" data-error>Enter an email address like name@example.com</p>');
    expect(page).toContain("<h1>Sign in</h1>");
  });

  it("then the lifetime reads in words", () => {
    expect([60, 900, 3600, 5400, 7200].map(lifetimeInWords)).toEqual(["1 minute", "15 minutes", "1 hour", "1 hour 30 minutes", "2 hours"]);
  });
});

describe("given a usable Sign-in link, when the consent screen renders", () => {
  it("then it names the client, its redirect host and the Scopes that will be granted, with Approve and Deny posting to the link", () => {
    const page = renderConsent({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["echo:read", "tonic:read"], action: "/oauth/link/abc" });
    expect(page).toContain('<h2 id="client">Fixture Client</h2>');
    expect(page).toContain("<strong>client.example.test</strong>");
    expect(page).toContain("<li><code>echo:read</code></li>\n<li><code>tonic:read</code></li>");
    expect(page).toContain('<form method="post" action="/oauth/link/abc">');
    expect(page).toContain('name="decision" value="approve"');
    expect(page).toContain('name="decision" value="deny"');
  });
});

describe("given a link that can't be used, when its page renders", () => {
  it("then a used or expired link says what happened and offers the start-again form with the email kept", () => {
    for (const page of [renderUsed({ ...shell, form: { ...form, email: "kept@example.test" } }), renderExpired({ ...shell, form: { ...form, email: "kept@example.test" } })]) {
      expect(page).toMatch(/already used|has expired/);
      expect(page).toContain('value="kept@example.test"');
    }
  });

  it("then a link opened in another browser, or one that matches nothing, says how to start again and shows no email", () => {
    expect(renderOtherBrowser(shell)).toContain("only in the browser where you asked for it");
    for (const page of [renderOtherBrowser(shell), renderStartAgain(shell)]) {
      expect(page).not.toContain("<form");
      expect(page).toContain("start signing in again");
    }
  });
});

describe("given Fermata's pages, when they render", () => {
  it("then each uses Overture's page shell by its stable path, with SRI from the site-shell manifest, and no inline script or style", () => {
    for (const page of ALL) {
      expect(page).toContain(`<link rel="stylesheet" href="/connect/assets/tokens.css" integrity="${ASSET_MANIFEST.files["tokens.css"]}">`);
      expect(page).toContain(`<link rel="stylesheet" href="/connect/assets/overture.css" integrity="${ASSET_MANIFEST.files["overture.css"]}">`);
      expect(page).toContain(`<script src="/connect/assets/accent.js" integrity="${ASSET_MANIFEST.files["accent.js"]}"></script>`);
      expect(page).toMatch(/<a class="skip-link" href="#main">[\s\S]*<header class="site-header">[\s\S]*<main id="main" tabindex="-1">[\s\S]*<footer class="site-footer">/);
      expect(page).not.toMatch(/<style|style=|<script(?![^>]*\bsrc=)|\son[a-z]+=/i);
    }
  });

  it("then every response header comes from one module: a CSP with no inline script or style, forms only to this origin, never cached, HSTS on the host's switch", () => {
    const h = pageHeaders(true);
    expect(h["content-security-policy"]).toBe(CSP);
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    expect(CSP).toContain("form-action 'self'");
    expect(CSP).toContain("frame-ancestors 'none'");
    expect(h["cache-control"]).toBe("no-store");
    expect(h["x-content-type-options"]).toBe("nosniff");
    // These pages are served at /oauth/link/<token> and link off-site: a Referer may name the origin, never the token.
    // Not no-referrer: a browser then posts the page's own form with "Origin: null", which D-266's check refuses.
    expect(h["referrer-policy"]).toBe("strict-origin");
    expect(pageHeaders(false)["referrer-policy"]).toBe("strict-origin");
    for (const page of ALL) expect(page).toContain('<meta name="referrer" content="strict-origin">');
    expect(h["strict-transport-security"]).toBe("max-age=31536000");
    expect(pageHeaders(false)["strict-transport-security"]).toBeUndefined();
  });

  it("then the registry names every page, each at its own path, and the HTML routes are the registry's", () => {
    expect(pageRegistry.map((p) => p.path)).toEqual(HTML_ROUTES);
    expect(new Set(HTML_ROUTES).size).toBe(19);
  });
});

describe("security: given values that reach a page from a client, a person or config", () => {
  it("then a Client label, a host, a Scope or a typed email can't add markup", () => {
    const evil = '<script>x()</script>"onmouseover="y';
    const pages = [
      renderConsent({ ...shell, clientLabel: evil, redirectHost: evil, identity: { source: { kind: "published", host: evil }, returnsToDevice: true }, scopes: [evil], action: "/oauth/link/abc" }),
      renderOwnerCode({ ...shell, clientLabel: evil, redirectHost: evil, identity: { source: { kind: "published", host: evil }, returnsToDevice: true }, scopes: [evil], lifetime: 600 }),
      renderSignIn({ ...shell, form: { ...form, email: evil, error: "email-invalid" } }),
    ];
    for (const page of pages) {
      expect(page).not.toContain("<script>x()");
      expect(page).not.toContain('"onmouseover="');
      expect(page).toContain("&lt;script&gt;");
    }
  });

  it("then a form never posts off this origin or outside /oauth/, and a privacy link that isn't https isn't live", () => {
    for (const action of ["https://evil.example/x", "//evil.example/x", "/elsewhere", "/oauth/../x", "javascript:alert(1)"]) {
      expect(renderSignIn({ ...shell, form: { ...form, action } })).toContain('action="/oauth/authorize"');
      expect(renderConsent({ ...shell, clientLabel: "c", redirectHost: "h", identity: WEBSITE, scopes: [], action })).toContain('action="/oauth/link"');
    }
    const page = renderSignIn({ ...shell, form: { ...form, privacyHref: "javascript:alert(1)" } });
    expect(page).not.toContain("javascript:");
  });
});

describe("given a form target or a link, when a page writes it", () => {
  it("then oauthPath keeps only same-origin /oauth/ paths, refusing dot segments plain or percent-encoded", () => {
    expect(oauthPath("/oauth/authorize?client_id=abc")).toBe("/oauth/authorize?client_id=abc");
    expect(oauthPath("/oauth/link/AbC-123_~")).toBe("/oauth/link/AbC-123_~");
    expect(oauthPath("/oauth/authorize?redirect_uri=https%3A%2F%2Fapp%2Eexample%2Fcb")).toBe("/oauth/authorize?redirect_uri=https%3A%2F%2Fapp%2Eexample%2Fcb");
    for (const bad of ["https://evil.example/oauth/x", "//evil.example/oauth/x", "/other", "/oauth/../admin", "/oauth/%2e%2e/admin", "/oauth/%2E%2E/admin", "/oauth/.%2e/admin", "/oauth/x\\y"]) {
      expect(oauthPath(bad), bad).toBeNull();
    }
  });
});

describe("given the sign-in form with Turnstile (FER-0003 PR 3, D-267)", () => {
  const withWidget = { ...form, turnstileSitekey: "1x00000000000000000000AA" };
  it("then the widget names the sitekey and the sign-in action, and its script is Turnstile's only, after the email field", () => {
    const page = renderSignIn({ ...shell, form: withWidget });
    expect(page).toContain('<div class="cf-turnstile" data-sitekey="1x00000000000000000000AA" data-action="sign-in" data-response-field-name="cf-turnstile-response"></div>');
    expect(page).toContain(`<script src="${TURNSTILE_SCRIPT}" async defer></script>`);
    expect(page.indexOf("cf-turnstile")).toBeGreaterThan(page.indexOf('id="email"'));
    expect(renderSignIn({ ...shell, form })).not.toContain("challenges.cloudflare.com");
  });

  it("then a failed check names the send button in the summary, keeps the email, and doesn't mark the email field invalid", () => {
    const page = renderSignIn({ ...shell, form: { ...withWidget, email: "typed@example.test", error: "check-failed" } });
    expect(page).toContain('<a href="#send">Confirm you&#39;re a person, then send the form again</a>');
    expect(page).toContain('value="typed@example.test"');
    expect(page).not.toContain("aria-invalid");
    expect(page).toContain('id="send"');
  });

  it("then only a Turnstile page lets challenges.cloudflare.com in, for scripts and frames, and nothing else changes", () => {
    expect(pageHeaders(true, true)["content-security-policy"]).toBe(TURNSTILE_CSP);
    // Pinned in full: the page CSP plus Turnstile's origin in script-src and frame-src, Trusted Types kept (D-86, D-267).
    expect(TURNSTILE_CSP).toBe(
      [
        "default-src 'none'",
        "script-src 'self' https://challenges.cloudflare.com",
        "style-src 'self'",
        "img-src 'none'",
        "connect-src 'none'",
        "frame-src https://challenges.cloudflare.com",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ].join("; "),
    );
    expect(pageHeaders(true)["content-security-policy"]).toBe(CSP);
    expect(CSP).not.toContain("challenges.cloudflare.com");
  });
});

describe("given the Owner approved a Private scope, when the code page renders (FER-0007)", () => {
  const model = { ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], lifetime: 600 };
  it("then it has a native, labelled one-time-code field and says how long the request waits", () => {
    const page = renderOwnerCode(model);
    expect(page).toContain('<label for="code">Code from your authenticator app or a backup code</label>');
    expect(page).toMatch(/<input id="code" name="code" type="text" autocomplete="one-time-code"[^>]*aria-describedby="code-hint"/);
    expect(page).toContain("waits for 10 minutes");
    expect(page).toContain('method="post" action="/oauth/owner-grant"');
    // FER-0008: the field takes a backup code too, so no digit-only keypad, and the hint names both kinds.
    expect(page).not.toContain("inputmode");
    expect(page).toContain("The 6-digit code from your authenticator app, or one of your backup codes.");
    expect(page).not.toContain("error-summary");
  });

  it("then a refused code shows a summary that takes focus and keeps what was typed, escaped", () => {
    const page = renderOwnerCode({ ...model, error: "refused", typed: '1"><b>' });
    expect(page).toMatch(/<div class="error-summary" tabindex="-1" autofocus[^>]*>/);
    expect(page).toContain('<a href="#code">');
    expect(page).toContain('value="1&quot;&gt;&lt;b&gt;"');
    expect(page).toContain('aria-invalid="true"');
    expect(page).toContain('aria-describedby="code-hint code-error"');
  });

  it("then the consent screen before it says a code from the authenticator app follows Approve, and only then", () => {
    const consent = { ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], action: "/oauth/link/abc" };
    expect(renderConsent({ ...consent, ownerCode: true })).toContain("After you approve, you'll be asked for a code from your authenticator app.");
    expect(renderConsent(consent)).not.toContain("authenticator");
  });

  it("then it lists every Scope asked for", () => {
    const page = renderOwnerCode({ ...model, scopes: ["echo:read", "fugue:write"] });
    expect(page).toContain("<li><code>echo:read</code></li>");
    expect(page).toContain("<li><code>fugue:write</code></li>");
  });

  it("then a waiting request says how long until another can start", () => {
    expect(renderOwnerWaiting({ ...shell, lifetime: 600 })).toContain("wait 10 minutes, then start again");
  });
});

describe("given a Pending owner grant has ended, when the page renders (FER-0007)", () => {
  it("then it says why in words, offers no form, and says how to start again", () => {
    const denied = renderOwnerEnded({ ...shell, reason: "denied" });
    expect(denied).toContain("denied");
    expect(denied).not.toContain("<form");
    expect(renderOwnerEnded({ ...shell, reason: "expired" })).toContain("expired");
    for (const reason of ["denied", "expired", "gone"] as const) expect(renderOwnerEnded({ ...shell, reason })).toContain("start again");
  });
});

// FER-0014 (FU-731): where the app's name comes from, and the box when access goes to this device.
describe("FER-0017: given the pages around the Owner's code", () => {
  it("then their footer is true whatever the app asked for", () => {
    const pages = [
      renderOwnerCode({ ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: WEBSITE, scopes: ["fugue:write"], lifetime: 600 }),
      renderOwnerWaiting({ ...shell, lifetime: 600 }),
      ...(["denied", "expired", "gone"] as const).map((reason) => renderOwnerEnded({ ...shell, reason })),
    ];
    for (const page of pages) {
      expect(page).toContain("This would give the app private access, so it takes a code from your authenticator app.");
      expect(page).not.toContain("asked for private access");
    }
  });
});

describe("given an app asks for access, when the consent page or an Owner code page renders", () => {
  const DOCUMENT = "https://apps.example.test/client.json";
  const REGISTERED = "Xy12AbCd34";
  const published = "<p>This app's details come from <strong>apps.example.test</strong>. Check that it's the app you meant.</p>";
  const selfChosen = "<p>This app chose its own name, and nobody has checked it.</p>";
  const scopes = ["fugue:write", "tonic:read"];
  const model = (clientId: string, redirectHost: string) => ({ ...shell, clientLabel: "Fixture Client", redirectHost, identity: clientIdentity(clientId, redirectHost), scopes });
  const consent = (id: string, host: string) => renderConsent({ ...model(id, host), action: "/oauth/link/abc", ownerCode: true });
  const code = (error?: "refused" | "locked") => (id: string, host: string) => renderOwnerCode({ ...model(id, host), lifetime: 600, ...(error === undefined ? {} : { error }) });
  const consentBox =
    "<p><strong>Approving sends access to a program on this device.</strong> Any program here could be using this app's name. Approve only if you started this sign-in yourself, just now.</p>";
  const codeBox =
    "<p><strong>The code sends access to a program on this device.</strong> Any program here could be using this app's name. Enter the code only if you started this sign-in yourself, just now.</p>";
  const PAGES = [
    { name: "the consent page", render: consent, box: consentBox, before: "<form" },
    { name: "the first code page", render: code(), box: codeBox, before: "<form" },
    { name: "the refused code page", render: code("refused"), box: codeBox, before: "<form" },
    { name: "the locked code page", render: code("locked"), box: codeBox, before: "<form" },
  ];
  const CLIENTS = [
    { from: "a metadata document", id: DOCUMENT, line: published, other: selfChosen },
    { from: "its own registration", id: REGISTERED, line: selfChosen, other: published },
  ];
  const WAYS = [
    { to: "a website", host: "client.example.test", device: false },
    { to: "this device", host: "127.0.0.1:33418", device: true },
  ];
  const CASES = PAGES.flatMap((p) => CLIENTS.flatMap((c) => WAYS.map((w) => ({ ...p, ...c, ...w }))));

  it.each(CASES)("then $name, for an app known by $from going back to $to, says where the name comes from and shows the box only for this device", (c) => {
    const page = c.render(c.id, c.host);
    // Always there, box or no box.
    expect(page).toContain(`<h2 id="client">Fixture Client</h2>\n${c.line}`);
    expect(page).not.toContain(c.other);
    expect(page).toContain(`<strong>${c.host}</strong>`);
    for (const s of scopes) expect(page).toContain(`<li><code>${s}</code></li>`);
    expect(page).toContain("Didn't start this?");
    // The box.
    expect(page.split('class="missing"').length - 1).toBe(c.device ? 1 : 0);
    expect(page.includes("on this device")).toBe(c.device);
    if (c.device) {
      expect(page).toContain(`<div class="missing" id="device-note">\n${c.box}\n</div>`);
      expect(page.indexOf(c.box)).toBeGreaterThan(page.indexOf("</ul>\n<", page.indexOf('id="client"')));
      expect(page.indexOf(c.box)).toBeLessThan(page.indexOf(c.before));
    }
  });

  it("then the code field is described by the box too, since a refused code's summary links past it, and only when there is one", () => {
    expect(code()(DOCUMENT, "localhost:8080")).toContain('aria-describedby="code-hint device-note"');
    expect(code("refused")(DOCUMENT, "localhost:8080")).toContain('aria-describedby="code-hint code-error device-note"');
    expect(code("refused")(DOCUMENT, "client.example.test")).toContain('aria-describedby="code-hint code-error"');
  });

  it("then Approve is described by the box, since moving by Tab skips it, and Deny is not; with no box nothing is", () => {
    expect(consent(DOCUMENT, "localhost:8080")).toContain('value="approve" aria-describedby="device-note">Approve</button>');
    expect(consent(DOCUMENT, "localhost:8080")).toContain('value="deny">Deny</button>');
    expect(consent(DOCUMENT, "client.example.test")).not.toContain("aria-describedby");
  });

  it("then the box is plain page text, never a live region, and wears a class of the shared markup contract (D-261)", () => {
    for (const p of PAGES) expect(p.render(DOCUMENT, "localhost")).not.toMatch(/<div class="missing"[^>]*(role|aria-live)=/);
    expect(SHELL_CLASSES).toContain("missing");
  });

  it("security: then an app that registered itself under a known app's name, or its website, is still said to be unchecked", () => {
    for (const clientLabel of ["Claude", "https://claude.ai", "apps.example.test"]) {
      const identity: ClientIdentity = clientIdentity(REGISTERED, "client.example.test");
      for (const page of [
        renderConsent({ ...shell, clientLabel, redirectHost: "client.example.test", identity, scopes, action: "/oauth/link/abc" }),
        renderOwnerCode({ ...shell, clientLabel, redirectHost: "client.example.test", identity, scopes, lifetime: 600 }),
      ]) {
        expect(page).toContain(selfChosen);
        expect(page).not.toContain("details come from");
      }
    }
  });
});
