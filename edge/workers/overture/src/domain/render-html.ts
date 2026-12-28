// Overture's pages as HTML (D-86): pure, page model in, HTML out. Every config
// value goes through escape.ts. No inline script or style (D-86's CSP): the
// stylesheets and scripts are the page shell's files at /connect/assets/,
// with SRI (D-261). Without JavaScript nothing is missing but the copy button
// and the accent picker, which page.js reveals (D-80).
import { attr, html, safeHref } from "./escape.ts";
import type { ChatPanel } from "./chat-page.ts";
import { headOf, headTags } from "./head.ts";
import { homeView, type Block, type HomePage, type Inline, type PageView, type Section } from "./home.ts";

function inline(parts: readonly Inline[]): string {
  return parts
    .map((p) => {
      switch (p.kind) {
        case "text":
        case "words":
          return html(p.text);
        case "strong":
          return `<strong>${html(p.text)}</strong>`;
        case "styled":
          return `<${p.tag}>${inline(p.content)}</${p.tag}>`;
        case "code":
          return `<code>${html(p.text)}</code>`;
        case "page":
          return `<a href="${attr(p.path)}">${html(p.label)}</a>`;
        case "link": {
          const href = safeHref(p.href);
          return href === null ? html(p.label) : `<a href="${attr(href)}">${html(p.label)}</a>`;
        }
      }
    })
    .join("");
}

/** A configured link shown as a button-like action; only an https link is live (security 2). */
function action(label: string, href: string, primary: boolean): string {
  const safe = safeHref(href);
  return safe === null ? html(label) : `<a class="action${primary ? " primary" : ""}" href="${attr(safe)}">${html(label)}</a>`;
}

/** Texts a visitor can copy, one by one, numbered over the whole page. page.js says how a copy went in the page's one status line, after the first of them. */
function cards(items: readonly { readonly tag: "span" | "code"; readonly text: string }[], from: number): string {
  return [
    '<ul class="questions">',
    ...items.map(({ tag, text }, i) => {
      const id = `question-${from + i}`;
      return `<li><${tag} id="${id}">${html(text)}</${tag}><button class="copy-question" type="button" data-copy-from="${id}" aria-describedby="${id}" hidden>Copy</button></li>`;
    }),
    "</ul>",
    ...(from === 1 ? ['<p class="status" id="question-status" role="status"></p>'] : []),
  ].join("\n");
}

/** A line that is only a link to another page is large enough to tap; a link inside a sentence stays part of it (WCAG 2.5.5). */
function wholeLine(parts: readonly Inline[]): string {
  const [only, ...rest] = parts;
  return only?.kind === "page" && rest.length === 0 ? `<a class="alone" href="${attr(only.path)}">${html(only.label)}</a>` : inline(parts);
}

function block(b: Block): string {
  switch (b.kind) {
    case "paragraph":
      if (b.look === "buttons") return `<p class="actions">${b.inline.flatMap((i) => (i.kind === "link" ? [i] : [])).map((l, i) => action(l.label, l.href, i === 0)).join(" ")}</p>`;
      return `<p${b.role === undefined ? "" : ` class="${b.role}"`}>${wholeLine(b.inline)}</p>`;
    case "heading":
      return `<h${b.level}>${wholeLine(b.inline)}</h${b.level}>`;
    case "code":
      // Long lines scroll inside the block, so it takes focus and has a name (WCAG 2.1.1); a group, since a landmark per block would crowd the page's own.
      return `<pre class="code" role="group" tabindex="0" aria-label="${attr(b.language === null ? "Code" : `Code, ${b.language}`)}"><code>${html(b.text)}</code></pre>`;
    case "quote":
      return `<blockquote>\n${b.blocks.map(block).join("\n")}\n</blockquote>`;
    case "list":
      if (b.cardsFrom !== undefined) return cards(b.items.map((i) => ({ tag: "code", text: i.map((c) => (c.kind === "code" ? c.text : "")).join("") })), b.cardsFrom);
      return `<ul>\n${b.items.map((i) => `<li>${inline(i)}</li>`).join("\n")}\n</ul>`;
    case "steps":
      return `<ol class="${b.look === "grid" ? "numbered" : "steps"}">\n${b.items.map((i) => `<li>${inline(i)}</li>`).join("\n")}\n</ol>`;
    case "posts":
      return `<ol class="log">\n${b.items.map((p) => `<li>\n<p class="date">${html(p.day)}</p>\n<div>\n<h2><a class="alone" href="${attr(p.path)}">${html(p.title)}</a></h2>\n<p>${html(p.summary)}</p>\n</div>\n</li>`).join("\n")}\n</ol>`;
    case "mcp-url":
      return [
        '<div class="url-row">',
        `<pre class="prompt"><code id="mcp-url">${html(b.url)}</code></pre>`,
        '<button class="button" id="copy-url" type="button" hidden>Copy the address</button>',
        "</div>",
        '<p class="status" id="copy-status" role="status"></p>',
      ].join("\n");
    case "questions":
      return cards(b.items.map((text) => ({ tag: "span", text })), 1);
    case "facts":
      return `<ul class="facts">\n${b.items.map((f) => `<li><span class="fact-value">${html(f.value)}</span> <span class="fact-label">${html(f.label)}</span></li>`).join("\n")}\n</ul>`;
    case "actions":
      return `<ul class="actions">\n${b.items.map((l, i) => `<li>${action(l.label, l.href, i === 0)}</li>`).join("\n")}\n</ul>`;
    case "links":
      return `<nav class="links" aria-label="${attr(b.label)}">\n<ul>\n${b.items.map((i) => `<li>${inline(i)}</li>`).join("\n")}\n</ul>\n</nav>`;
    case "chat":
      return chatPanel(b.panel);
    case "source":
      return `<p class="source">From ${html(b.motif)}.</p>`;
    case "noscript":
      return `<noscript><p>${inline(b.inline)}</p></noscript>`;
  }
}

/** JSON for a double-quoted data attribute: escaped like any attribute, read back with JSON.parse. */
const data = (value: unknown) => attr(JSON.stringify(value));

/**
 * The chat panel (OVT-0006): native labelled controls (D-123), the
 * conversation as a list of turns the page's script fills (D-122), one
 * polite status and one assertive alert region. The form and the example
 * questions start hidden; the script shows them, so without JavaScript only
 * the noscript note and its link are offered.
 */
function chatPanel(c: ChatPanel): string {
  const callable = c.callable.map((m) => `<option value="${attr(m.id)}"${m.id === c.defaultModel ? " selected" : ""}>${html(m.label)}</option>`);
  const disabled = c.disabled.map((m) => `<option disabled>${html(m.label)} (${html(m.provider)}): connect your own agent to use this model</option>`);
  const others = c.disabled.map((m) => m.label);
  const named = others.length > 1 ? `${others.slice(0, -1).join(", ")} and ${others[others.length - 1] ?? ""}` : (others[0] ?? "");
  return [
    `<div class="chat-panel" id="chat-panel" data-sitekey="${attr(c.sitekey)}" data-models="${data(c.callable)}" data-message-chars="${c.messageChars}" data-history-turns="${c.historyTurns}" data-history-chars="${c.historyChars}" data-link-places="${data(c.places)}" data-tool-phrases="${data(c.phrases)}" data-refusals="${data(c.refusals)}">`,
    '<div class="chat-bar">',
    `<p class="chat-title">${html(c.title)}</p>`,
    '<div class="chat-model">',
    '<label for="chat-model">Model</label>',
    '<select id="chat-model" name="model" aria-describedby="chat-model-note">',
    `<optgroup label="Runs here">\n${callable.join("\n")}\n</optgroup>`,
    `<optgroup label="Other providers: connect your own agent to use these">\n${disabled.join("\n")}\n</optgroup>`,
    "</select>",
    "</div>",
    "</div>",
    `<p class="hint" id="chat-model-note">${html(named)} can't be called here. <a href="${attr(c.connectHref)}">Connect your own agent</a> to use them.</p>`,
    '<section class="conversation" aria-labelledby="chat-conversation">',
    '<h2 id="chat-conversation" class="visually-hidden">Conversation</h2>',
    '<p class="empty" id="chat-empty">No questions yet. Ask one below.</p>',
    '<ol class="turns" id="chat-turns"></ol>',
    "</section>",
    '<form class="ask" id="chat-form" hidden>',
    '<label for="chat-question">Your question (required)</label>',
    `<textarea id="chat-question" name="message" rows="2" maxlength="${c.messageChars}" aria-describedby="chat-question-note" required></textarea>`,
    // FU-830: the answers come before this box, so a reader's "next heading" from it passes them by.
    '<p class="visually-hidden" id="chat-question-note">Answers appear above this box. Go to the previous heading to read them.</p>',
    '<div class="turnstile" id="chat-turnstile"></div>',
    '<div class="ask-actions">',
    '<button class="button" type="submit">Send</button>',
    '<button class="button" id="chat-stop" type="button" hidden>Stop</button>',
    "</div>",
    "</form>",
    '<p class="status" id="chat-status" role="status"></p>',
    '<p class="alert" id="chat-alert" role="alert"></p>',
    "</div>",
    '<div class="examples" id="chat-examples" hidden>',
    '<p id="chat-examples-label">Try asking</p>',
    '<ul aria-labelledby="chat-examples-label">',
    ...c.examples.map((q) => `<li><button class="example" type="button" data-fill="${attr(q)}">${html(q)}</button></li>`),
    "</ul>",
    "</div>",
    `<p class="note">${html(c.note)}</p>`,
  ].join("\n");
}

function section(s: Section): string {
  const body = s.blocks.map(block).join("\n");
  if (s.continues === true) return `<div class="continued">\n${body}\n</div>`;
  if (s.level === 1) return `${s.name === undefined ? "" : `<p class="name">${html(s.name)}</p>\n`}<h1>${html(s.heading)}</h1>\n${body}`;
  const heading = `<h2 id="${attr(s.id)}">${html(s.heading)}</h2>`;
  // The footer's links are one line; its heading is for readers and the Markdown twin, not shown.
  if (s.place === "footer") return `<nav aria-labelledby="${attr(s.id)}">\n<h2 id="${attr(s.id)}" class="visually-hidden">${html(s.heading)}</h2>\n${body}\n</nav>`;
  const cls = s.place === "panel" ? ' class="panel"' : s.place === "showcase" ? ' class="showcase"' : "";
  return `<section${cls} aria-labelledby="${attr(s.id)}">\n${heading}\n${body}\n</section>`;
}

/** The sections in order, each run of doors side by side in a box with no role: every door is a landmark of its own (OVT-0017). */
function flow(sections: readonly Section[]): string[] {
  return sections.flatMap((s, i) => {
    if (s.door !== true) return [section(s)];
    const opens = sections[i - 1]?.door !== true;
    const closes = sections[i + 1]?.door !== true;
    return [`${opens ? '<div class="doors">\n' : ""}${section(s)}${closes ? "\n</div>" : ""}`];
  });
}

function picker(model: PageView): string {
  // Each choice is a dot of its colour; its name is the button's text, for readers only.
  const choices = model.accents.map((a, i) => `<button class="accent-choice" id="accent-${attr(a)}" type="button" data-accent-choice="${attr(a)}" aria-pressed="${i === 0}"><span class="swatch swatch-${attr(a)}"></span><span class="visually-hidden">${html(a.charAt(0).toUpperCase() + a.slice(1))}</span></button>`);
  return ['<div class="accent-picker" id="accent-picker" role="group" aria-labelledby="accent-label" hidden>', '<p id="accent-label">Accent</p>', ...choices, "</div>"].join("\n");
}

/** The Home page, from its config. */
export function renderHtml(model: HomePage): string {
  return renderPage(homeView(model));
}

/** Any page: the shell (assets, skip link, header, footer with the accent picker) around its sections. */
export function renderPage(model: PageView): string {
  const all = model.sections;
  const home = model.layout === "home";
  const inMain = all.filter((s) => s.place !== "footer");
  // On the Home page the intro (h1) and the connect panel open the page side by side.
  const lead = home ? inMain.filter((s) => s.level === 1 || s.place === "panel") : [];
  const rest = inMain.filter((s) => !lead.includes(s));
  const main = [...(lead.length > 0 ? [`<div class="hero">\n${lead.map((s) => (s.level === 1 ? `<div class="intro">\n${section(s)}\n</div>` : section(s))).join("\n")}\n</div>`] : []), ...flow(rest)].join("\n");
  const footer = all.filter((s) => s.place === "footer").map(section);
  const a = model.assets;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(model.title)}</title>
${headTags(headOf(model))}<link rel="icon" href="${attr(a.icon)}" type="image/svg+xml">
<link rel="stylesheet" href="${attr(a.tokens.href)}" integrity="${attr(a.tokens.integrity)}">
<link rel="stylesheet" href="${attr(a.site.href)}" integrity="${attr(a.site.integrity)}">
${model.still === true ? "" : `<script src="${attr(a.accent.href)}" integrity="${attr(a.accent.integrity)}"></script>\n<script type="module" src="${attr(a.page.href)}" integrity="${attr(a.page.integrity)}"></script>\n`}${(model.scripts ?? []).map((s) => (s.kind === "module" ? `<script type="module" src="${attr(s.ref.href)}" integrity="${attr(s.ref.integrity)}"></script>\n` : `<script src="${attr(s.href)}" async defer></script>\n`)).join("")}</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
${home ? "" : `<header class="site-header">\n<p class="site-name">${html(model.siteName)}</p>\n</header>\n`}<main id="main" tabindex="-1"${home ? ' class="home"' : model.layout === "chat" ? ' class="chat"' : ""}>
${main}
</main>
<footer class="site-footer${home ? " home" : ""}">
${[...footer, ...(model.still === true ? [] : [picker(model)])].join("\n")}
</footer>
</body>
</html>
`;
}
