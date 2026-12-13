// Overture's pages as HTML (D-86): pure, page model in, HTML out. Every config
// value goes through escape.ts. No inline script or style (D-86's CSP): the
// stylesheets and scripts are the page shell's files at /connect/assets/,
// with SRI (D-261). Without JavaScript nothing is missing but the copy button
// and the accent picker, which page.js reveals (D-80).
import { attr, html, safeHref } from "./escape.ts";
import { homeView, type Block, type HomePage, type Inline, type PageView, type Section } from "./home.ts";

function inline(parts: readonly Inline[]): string {
  return parts
    .map((p) => {
      switch (p.kind) {
        case "text":
          return html(p.text);
        case "strong":
          return `<strong>${html(p.text)}</strong>`;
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

function block(b: Block): string {
  switch (b.kind) {
    case "paragraph":
      return `<p${b.role === "lead" ? ' class="lead"' : b.role === "chat-offer" ? ' class="chat-offer"' : ""}>${inline(b.inline)}</p>`;
    case "list":
      return `<ul>\n${b.items.map((i) => `<li>${inline(i)}</li>`).join("\n")}\n</ul>`;
    case "steps":
      return `<ol class="steps">\n${b.items.map((i) => `<li>${inline(i)}</li>`).join("\n")}\n</ol>`;
    case "mcp-url":
      return [
        '<div class="url-row">',
        `<pre class="prompt"><code id="mcp-url">${html(b.url)}</code></pre>`,
        '<button class="button" id="copy-url" type="button" hidden>Copy the MCP URL</button>',
        "</div>",
        '<p class="status" id="copy-status" role="status"></p>',
      ].join("\n");
  }
}

function section(s: Section): string {
  const body = s.blocks.map(block).join("\n");
  if (s.level === 1) return `<h1>${html(s.heading)}</h1>\n${body}`;
  const heading = `<h2 id="${attr(s.id)}">${html(s.heading)}</h2>`;
  if (s.place === "footer") return `<nav aria-labelledby="${attr(s.id)}">\n${heading}\n${body}\n</nav>`;
  return `<section${s.place === "panel" ? ' class="panel"' : ""} aria-labelledby="${attr(s.id)}">\n${heading}\n${body}\n</section>`;
}

function picker(model: PageView): string {
  const choices = model.accents.map((a, i) => `<button class="accent-choice" id="accent-${attr(a)}" type="button" data-accent-choice="${attr(a)}" aria-pressed="${i === 0}">${html(a.charAt(0).toUpperCase() + a.slice(1))}</button>`);
  return ['<div class="accent-picker" id="accent-picker" role="group" aria-labelledby="accent-label" hidden>', '<p id="accent-label">Accent colour</p>', ...choices, "</div>"].join("\n");
}

/** The Home page (the registry's render for "/"). */
export function renderHtml(model: HomePage): string {
  return renderPage(homeView(model));
}

/** Any page: the shell (assets, skip link, header, footer with the accent picker) around its sections. */
export function renderPage(model: PageView): string {
  const all = model.sections;
  const main = all.filter((s) => s.place !== "footer").map(section).join("\n");
  const footer = all.filter((s) => s.place === "footer").map(section);
  const a = model.assets;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(model.title)}</title>
<link rel="stylesheet" href="${attr(a.tokens.href)}" integrity="${attr(a.tokens.integrity)}">
<link rel="stylesheet" href="${attr(a.site.href)}" integrity="${attr(a.site.integrity)}">
<script src="${attr(a.accent.href)}" integrity="${attr(a.accent.integrity)}"></script>
<script type="module" src="${attr(a.page.href)}" integrity="${attr(a.page.integrity)}"></script>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
<p class="site-name">${html(model.siteName)}</p>
</header>
<main id="main" tabindex="-1">
${main}
</main>
<footer class="site-footer">
${[...footer, picker(model)].join("\n")}
</footer>
</body>
</html>
`;
}
