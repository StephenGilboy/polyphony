// Fermata's sign-in pages as pure render functions over page models (D-86,
// FER-0003). They use Overture's page shell by its stable paths with SRI
// (D-261): the skip link, header.site-header, main#main, footer.site-footer,
// .panel, .field and .error-summary. No inline script or style. Forms are
// native and labelled (D-123): an error shows a summary that takes focus
// and names the field, and nothing typed is lost.
import type { AgentsOffer } from "../oauth/agents_offer.ts";
import type { ClientIdentity } from "../oauth/client_identity.ts";
import { CODE_FOLLOWS, type ConsentProblem, agentsQuestion, problemSummary } from "./agents_question.ts";
import { DEVICE_NOTE_ID, deviceNote, sourceLine } from "./client_lines.ts";
import { html, oauthPath, safeHref } from "./escape.ts";
import { TURNSTILE_ACTION, TURNSTILE_FIELD, TURNSTILE_GRANTS_ACTION } from "../sign_in/turnstile.ts";

export interface AssetRef {
  readonly href: string;
  readonly integrity: string;
}

/** Overture's shell files: the token and site stylesheets, and the accent script (D-88). */
export interface PageAssets {
  readonly tokens: AssetRef;
  readonly site: AssetRef;
  readonly accent: AssetRef;
}

/** What every page shares. */
export interface Shell {
  readonly siteName: string;
  readonly assets: PageAssets;
}

/** The sign-in form, alone or under a used or expired link's words. */
export interface SignInForm {
  /** Where the form posts: the authorization it belongs to, a path under /oauth/. */
  readonly action: string;
  /** What the person typed, kept on an error and on a used link in the browser that asked. */
  readonly email: string;
  /** The Sign-in link's lifetime, in seconds (D-240). */
  readonly linkLifetime: number;
  readonly privacyHref: string;
  readonly error?: "email-missing" | "email-invalid" | "check-failed";
  /** Turnstile's sitekey (FER-0003 PR 3): the form shows the widget, and its page sends TURNSTILE_CSP. */
  readonly turnstileSitekey?: string;
  /** What the link opens: an authorization (the default) or the Grants page (D-325). */
  readonly purpose?: "grants";
}

export interface SignInPage extends Shell {
  readonly form: SignInForm;
}

export interface ConsentPage extends Shell {
  readonly clientLabel: string;
  /** The host the client's redirect URI sends the person back to. */
  readonly redirectHost: string;
  /** Where the app's name comes from, and whether access goes to this device (FER-0014). */
  readonly identity: ClientIdentity;
  /** The Scopes that will actually be granted, as Counterpoint decided them. */
  readonly scopes: readonly string[];
  /** Where Approve and Deny post: the link's own path. */
  readonly action: string;
  /** FER-0007: the Scopes include a Private one, so a code from the Owner's authenticator follows Approve. */
  readonly ownerCode?: boolean;
  /** FER-0017: the Owner is asked whether agents will use the app; `scopes` is then what the wide answer gives. */
  readonly question?: AgentsOffer;
  /** Why the page came back after an approval that did nothing. */
  readonly problem?: ConsentProblem;
}

/** A link that can't be used: the words say why, and the form starts again where it can. */
export interface LinkEndPage extends Shell {
  /** The start-again form, or none (a link opened in another browser, or one that matches nothing). */
  readonly form?: SignInForm;
}

/** Overture's shell files as the site-shell manifest names them (D-261): same origin, SRI on each. */
export function assetsFrom(manifest: { readonly path: string; readonly files: Readonly<Record<"tokens.css" | "overture.css" | "accent.js", string>> }): PageAssets {
  const ref = (name: "tokens.css" | "overture.css" | "accent.js") => ({ href: `${manifest.path}${name}`, integrity: manifest.files[name] });
  return { tokens: ref("tokens.css"), site: ref("overture.css"), accent: ref("accent.js") };
}

/** A Sign-in link's lifetime in words: "15 minutes", "1 hour", "1 hour 30 minutes". */
export function lifetimeInWords(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  return [h > 0 ? part(h, "hour") : "", m > 0 ? part(m, "minute") : ""].filter((p) => p !== "").join(" ");
}

const ERROR_TEXT = {
  "email-missing": "Enter your email address",
  "email-invalid": "Enter an email address like name@example.com",
  "check-failed": "Confirm you're a person, then send the form again",
} as const;

/** Turnstile's script: Cloudflare serves it unversioned, so it can't carry SRI: D-267's one exception to D-261, on pages with the sign-in form only. */
export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js";

function widget(sitekey: string | undefined, action: string): string {
  if (sitekey === undefined) return "";
  return `<div class="cf-turnstile" data-sitekey="${html(sitekey)}" data-action="${action}" data-response-field-name="${TURNSTILE_FIELD}"></div>
<script src="${TURNSTILE_SCRIPT}" async defer></script>
`;
}

/** The sign-in form, for an authorization or the Grants page. */
export function signInForm(f: SignInForm): string {
  const grants = f.purpose === "grants";
  const action = oauthPath(f.action) ?? (grants ? "/oauth/grants" : "/oauth/authorize");
  const privacy = safeHref(f.privacyHref);
  const error = f.error === undefined ? "" : ERROR_TEXT[f.error];
  const emailError = f.error === "email-missing" || f.error === "email-invalid";
  const summary =
    f.error === undefined
      ? ""
      : `<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul><li><a href="#${f.error === "check-failed" ? "send" : "email"}">${html(error)}</a></li></ul>
</div>
`;
  return `${summary}<form method="post" action="${html(action)}" novalidate>
<div class="field">
<label for="email">Email address</label>
<p class="hint" id="email-hint" data-hint>We send a Sign-in link${grants ? " that opens your connections" : ""} to this address. It works once, in this browser, for ${html(lifetimeInWords(f.linkLifetime))}.</p>
${emailError ? `<p class="error" id="email-error" data-error>${html(error)}</p>\n` : ""}<input id="email" name="email" type="email" autocomplete="email" spellcheck="false" value="${html(f.email)}" aria-describedby="email-hint${emailError ? " email-error" : ""}"${emailError ? ' aria-invalid="true"' : ""}>
</div>
${widget(f.turnstileSitekey, grants ? TURNSTILE_GRANTS_ACTION : TURNSTILE_ACTION)}<button class="button" id="send" type="submit">Send me a Sign-in link</button>
</form>
<p>${privacy === null ? "How we use your email is in the privacy note." : `How we use your email: <a href="${html(privacy)}">the privacy note</a>.`}</p>`;
}

const SIGN_IN_FOOTER = "Signing in with your email only proves you can read it. Nothing is granted until you approve.";

/** A whole page in Overture's shell. */
export function page(shell: Shell, title: string, body: string, heading: string = title, footer: string = SIGN_IN_FOOTER): string {
  const a = shell.assets;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin">
<title>${html(title)} - ${html(shell.siteName)}</title>
<link rel="stylesheet" href="${html(a.tokens.href)}" integrity="${html(a.tokens.integrity)}">
<link rel="stylesheet" href="${html(a.site.href)}" integrity="${html(a.site.integrity)}">
<script src="${html(a.accent.href)}" integrity="${html(a.accent.integrity)}"></script>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
<p class="site-name">${html(shell.siteName)}</p>
</header>
<main id="main" tabindex="-1">
<h1>${html(heading)}</h1>
${body}
</main>
<footer class="site-footer">
<p>${html(footer)}</p>
</footer>
</body>
</html>
`;
}

export function renderSignIn(m: SignInPage): string {
  return page(m, m.form.error === undefined ? "Sign in" : "Error: Sign in", `<section class="panel" aria-label="Sign in">\n${signInForm(m.form)}\n</section>`, "Sign in");
}

export function renderCheckInbox(m: Shell & { readonly linkLifetime: number }): string {
  return page(
    m,
    "Check your inbox",
    `<p role="status">If that address can receive mail, a Sign-in link is on its way. Open it in this browser within ${html(lifetimeInWords(m.linkLifetime))}. It works once.</p>
<p>No mail? Check your spam folder, or go back to your app and start again.</p>`,
  );
}

export function renderConsent(m: ConsentPage): string {
  const action = oauthPath(m.action) ?? "/oauth/link";
  const ownerCode = m.ownerCode === true;
  const scopes = m.scopes.map((s) => `<li><code>${html(s)}</code></li>`).join("\n");
  const host = `<strong>${html(m.redirectHost)}</strong>`;
  const beforeButtons = `${deviceNote(m.identity, "consent")}<p>Didn't start this? Choose Deny. Nothing is granted.</p>`;
  // The form says which page it came from, so an answer counts only for the page that asked (FER-0017).
  const form = (from: "question" | "plain") => `<form method="post" action="${html(action)}">
<input type="hidden" name="page" value="${from}">`;
  const body =
    m.question === undefined
      ? `<p>If you approve, you go back to ${host}, and this app can use:</p>
<ul>
${scopes}
</ul>
${ownerCode ? CODE_FOLLOWS : ""}${beforeButtons}
${form("plain")}`
      : `<p>If you approve, you go back to ${host}.</p>
${form("question")}
${agentsQuestion(m.question, m.scopes, ownerCode, m.problem)}${beforeButtons}`;
  return page(
    m,
    m.problem === undefined ? "Approve access" : "Error: Approve access",
    `${problemSummary(m.problem, m.question !== undefined)}<section class="panel" aria-labelledby="client">
<h2 id="client">${html(m.clientLabel)}</h2>
${sourceLine(m.identity.source)}
${body}
<button class="button" type="submit" name="decision" value="approve"${m.identity.returnsToDevice ? ` aria-describedby="${DEVICE_NOTE_ID}"` : ""}>Approve</button>
<button class="button" type="submit" name="decision" value="deny">Deny</button>
</form>
</section>`,
    "Approve access",
  );
}

function linkEnd(m: LinkEndPage, title: string, words: string): string {
  return page(m, title, `<p>${html(words)}</p>${m.form === undefined ? "\n<p>Go back to your app and start signing in again.</p>" : `\n<section class="panel" aria-label="Start again">\n${signInForm(m.form)}\n</section>`}`);
}

export const renderUsed = (m: LinkEndPage) => linkEnd(m, "This Sign-in link was already used", "Each Sign-in link works once. Ask for a new one.");
export const renderExpired = (m: LinkEndPage) => linkEnd(m, "This Sign-in link has expired", "Sign-in links stop working after a short time. Ask for a new one.");
export const renderOtherBrowser = (m: Shell) =>
  linkEnd(m, "Open this link where you asked for it", "A Sign-in link works only in the browser where you asked for it. Open the mail there, or start again in this browser.");
export const renderStartAgain = (m: Shell) => linkEnd(m, "This link can't be used", "This Sign-in link isn't one we can use.");
