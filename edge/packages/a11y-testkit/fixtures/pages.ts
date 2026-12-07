// The fixtures' render functions: pure, page model in, HTML out (D-86). The
// models are fixture data written in this folder, so the body snippets are
// trusted text, not visitor input.

/** Subresource Integrity hashes of the static assets (html-validate's require-sri). */
export interface AssetIntegrity {
  readonly tokens: string;
  readonly site: string;
  readonly accent: string;
  readonly trap: string;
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

/** The deferred script of the focus-trap fixture. */
export const trapScript = (assets: AssetIntegrity) => `\n<script src="/assets/trap.js" integrity="${assets.trap}" defer></script>`;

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

export const CLEAN_BODY = `<p>Some text with an <a id="inline" href="/">inline link</a> inside a sentence.</p>
<p><button class="button" id="press" type="button">Press</button></p>
<p><label for="name">Your name</label> <input class="input" id="name" type="text" autocomplete="name"></p>
<pre class="code" id="code" tabindex="0" aria-label="Example code"><code>const message = "a line of code that is wider than a phone screen, so it scrolls";</code></pre>`;
