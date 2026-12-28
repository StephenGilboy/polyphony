// The fixtures' render functions: pure, page model in, HTML out (D-86). The
// models are fixture data written in this folder, so the body snippets are
// trusted text, not visitor input.
import { createHash } from "node:crypto";

/** Subresource Integrity hashes of the static assets (html-validate's require-sri). */
export interface AssetIntegrity {
  readonly tokens: string;
  readonly site: string;
  readonly accent: string;
  readonly trap: string;
  readonly lateScroll: string;
  readonly form: string;
  readonly chat: string;
}

export interface FixturePage {
  readonly assets: AssetIntegrity;
  readonly title: string;
  readonly heading: string;
  /** Trusted fixture markup for inside <main>, after the h1. */
  readonly body: string;
  readonly skipLink?: boolean;
  /** Extra trusted markup for <head>, such as a deferred script. */
  readonly head?: string;
}

const head = (title: string, assets: AssetIntegrity, extra = "") => `<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="/assets/tokens.css" integrity="${assets.tokens}">
<link rel="stylesheet" href="/assets/site.css" integrity="${assets.site}">
<script src="/assets/accent.js" integrity="${assets.accent}"></script>${extra}
</head>`;

/** The deferred scripts of the form and chat fixtures. */
export const formScript = (assets: AssetIntegrity) => `\n<script src="/assets/form.js" integrity="${assets.form}" defer></script>`;
export const chatScript = (assets: AssetIntegrity) => `\n<script src="/assets/chat.js" integrity="${assets.chat}" defer></script>`;

/** The site's stand-in for an outside human-check script (served from /__site/, never fetched from another origin). */
export const HUMAN_STUB = 'window.fixtureHuman = () => "fixture-token";\n';
export const humanStubScript = `\n<script src="/__site/human.js" integrity="sha384-${createHash("sha384").update(HUMAN_STUB).digest("base64")}" async></script>`;

/** The deferred script of the focus-trap fixture. */
export const trapScript = (assets: AssetIntegrity) => `\n<script src="/assets/trap.js" integrity="${assets.trap}" defer></script>`;

/** The deferred script of the late-scroll fixture. */
export const lateScrollScript = (assets: AssetIntegrity) => `\n<script src="/assets/late-scroll.js" integrity="${assets.lateScroll}" defer></script>`;

export function renderPage(model: FixturePage): string {
  const skip = model.skipLink === false ? "" : '<a class="skip" id="skip" href="#main">Skip to content</a>\n';
  return `<!DOCTYPE html>
<html lang="en">
${head(model.title, model.assets, model.head)}
<body>
${skip}<header class="top">
<p class="brand">Fixture</p>
<nav aria-label="Main">
<ul>
<li><a class="nav" id="nav-home" href="/">Home</a></li>
</ul>
</nav>
</header>
<main id="main" tabindex="-1">
<h1>${model.heading}</h1>
${model.body}
</main>
<footer class="bottom">
<p>Fixture footer.</p>
</footer>
</body>
</html>
`;
}

export interface FixtureView {
  readonly assets: AssetIntegrity;
  readonly title: string;
  readonly heading: string;
  /** false leaves lang off the document (the missing-lang defect). */
  readonly lang?: false;
}

/** A view (D-62): a document inside a host's iframe, so no skip link and no site chrome. */
export function renderView(model: FixtureView): string {
  return `<!DOCTYPE html>
<html${model.lang === false ? "" : ' lang="en"'}>
${head(model.title, model.assets)}
<body>
<main>
<h1>${model.heading}</h1>
<p>A view shows one thing inside its host.</p>
<p><button class="button" id="view-press" type="button">Choose</button></p>
</main>
</body>
</html>
`;
}

/** A page with only a main landmark and the body given: no skip link, header, navigation or footer (ACC-0003's /expect-mismatch). */
export function renderBare(model: FixturePage): string {
  return `<!DOCTYPE html>
<html lang="en">
${head(model.title, model.assets, model.head)}
<body>
<main>
<h1>${model.heading}</h1>
${model.body}
</main>
</body>
</html>
`;
}

export const CLEAN_BODY = `<p>Some text with an <a id="inline" href="/">inline link</a> inside a sentence.</p>
<p><button class="button" id="press" type="button">Press</button></p>
<p><label for="name">Your name</label> <input class="input" id="name" type="text" autocomplete="name"></p>
<pre class="code" id="code" tabindex="0" aria-label="Example code"><code>const message = "a line of code that is wider than a phone screen, so it scrolls";</code></pre>`;

// ------------------------------------------------------------ the form

/** One defect for a form fixture, on both the server's answer and the client (form.js). */
export type FormDefect = "" | "no-label" | "no-fieldset" | "disabled-submit" | "colour-only" | "no-focus" | "focus-back" | "lose-input" | "block-paste" | "block-beforeinput" | "refuse-paste" | "noscript" | "describedby";

export interface FormState {
  readonly email: string;
  readonly code: string;
  /** Field names the server refused. */
  readonly failed: readonly ("email" | "code")[];
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const MESSAGES = { email: ["Email", "Enter an address like name@example.com"], code: ["Sign-in code", "Enter the six digits from your authenticator app"] } as const;

/** The form's markup: blank, or the server's answer to a refused POST (D-123: summary first, values kept). */
export function formMarkup(defect: FormDefect, state: FormState | null, action = "/form"): string {
  const failed = state?.failed ?? [];
  const value = (name: "email" | "code") => {
    const v = state?.[name] ?? "";
    return v === "" || (defect === "lose-input" && failed.includes(name)) ? "" : ` value="${escapeHtml(v)}"`;
  };
  const marked = (name: "email" | "code") => failed.includes(name) && defect !== "colour-only";
  const field = (name: "email" | "code", label: string, hint: string, attrs: string) => {
    const error = marked(name) ? `\n<p class="error" id="${name}-error" data-error>${MESSAGES[name][1]}</p>` : "";
    const invalid = marked(name) ? ' aria-invalid="true"' : "";
    const border = failed.includes(name) && defect === "colour-only" ? " error-border" : "";
    const tied = marked(name) ? `${name}-hint ${name}-error` : `${name}-hint`;
    // The describedby defect: the email names an id that doesn't exist, and nothing names the code's hint.
    const described = defect !== "describedby" ? tied : name === "email" ? `${tied} email-note` : tied.replace(`${name}-hint`, "").trim();
    const labelled = defect === "no-label" && name === "email" ? "" : `<label for="${name}">${label} (required)</label>\n`;
    const placeholder = defect === "no-label" && name === "email" ? ' placeholder="Email (required)"' : "";
    return `<div class="field">
${labelled}<p class="hint" id="${name}-hint" data-hint>${hint}</p>
<input class="input${border}" id="${name}" name="${name}" ${attrs} required${described ? ` aria-describedby="${described}"` : ""}${invalid}${value(name)}${placeholder}>${error}
</div>`;
  };
  const summaryBody = failed.length === 0 || defect === "colour-only" ? "" : `<div class="summary" id="error-summary" tabindex="-1"${defect === "no-focus" ? "" : " autofocus"} aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul>
${failed.map((n) => `<li><a href="#${n}">${MESSAGES[n][0]}: ${MESSAGES[n][1]}</a></li>`).join("\n")}
</ul>
</div>
`;
  const summary = defect === "noscript" && summaryBody !== "" ? `<noscript>${summaryBody}</noscript>\n` : summaryBody;
  const choices = `<label class="choice"><input id="reply-email" name="reply" type="radio" value="email" checked> By email</label>
<label class="choice"><input id="reply-none" name="reply" type="radio" value="none"> No reply needed</label>`;
  const group = defect === "no-fieldset" ? `<div class="field">\n<p>Reply</p>\n${choices}\n</div>` : `<fieldset class="field">\n<legend>Reply (required)</legend>\n${choices}\n</fieldset>`;
  const disabled = defect === "disabled-submit" ? " disabled" : "";
  return `${summary}<form class="form" action="${action}" method="post" novalidate data-fixture-form${defect === "" ? "" : ` data-defect="${defect}"`}>
${field("email", "Email", "We reply to this address.", 'type="email" autocomplete="email"')}
${field("code", "Sign-in code", "Six digits from your authenticator app.", 'type="text" inputmode="numeric" autocomplete="one-time-code"')}
${group}
<p><button class="button" type="submit"${disabled}>Send</button></p>
</form>`;
}

/** The fixture Worker's validation: which fields it refuses. */
export function refusedFields(body: URLSearchParams): ("email" | "code")[] {
  const out: ("email" | "code")[] = [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.get("email") ?? "")) out.push("email");
  if (!/^[0-9]{6}$/.test(body.get("code") ?? "")) out.push("code");
  return out;
}

// ------------------------------------------------------------ the chat

export type ChatMode = "clean" | "every-token" | "partial" | "live-article" | "blur" | "repeat-adjacent" | "repeat-apart";

/** The chat's markup: turns, two polite regions (the second only for the two-region defect), the question box. */
export function chatMarkup(mode: ChatMode, endpoint?: string, session?: string): string {
  const chatter = mode === "every-token" ? '\n<p class="status" role="status" id="chatter"></p>' : "";
  return `<section class="chat" aria-labelledby="chat-title" data-chat="${mode}"${endpoint ? ` data-endpoint="${endpoint}"` : ""}${session ? ` data-session="${session}"` : ""}>
<h2 id="chat-title">Ask the fixture</h2>
<div id="turns"></div>
<p class="status" role="status" id="status"></p>${chatter}
<form class="ask" action="/chat" method="post">
<div class="field">
<label for="question">Your question</label>
<input class="input" id="question" name="question" type="text">
</div>
<p><button class="button" type="submit">Ask</button></p>
</form>
</section>`;
}

/** The fixture chat's answer, as the events chat.js plays. */
export const CHAT_TOOL = "Looked up the profile";
export const CHAT_PARAGRAPHS = ["The fixture answers in two short paragraphs.", "This is the second one, and it is complete."] as const;

/** The fixture Worker's stream answer: Server-Sent Events, one per line. */
export function chatStream(): string {
  const events: object[] = [{ type: "tool", line: CHAT_TOOL }];
  CHAT_PARAGRAPHS.forEach((p, i) => {
    if (i > 0) events.push({ type: "token", text: "\n\n" });
    for (const word of p.split(" ")) events.push({ type: "token", text: word });
  });
  events.push({ type: "done" });
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
}
