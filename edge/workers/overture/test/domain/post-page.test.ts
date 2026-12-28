// A Post's own page and its twin (FUG-0010, D-438, D-439), pure: outcomes
// are handed in here; test/compose/post.test.ts has Counterpoint's own.
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { postsOffered } from "../../src/domain/posts.ts";
import { type Block, type Node, SAMPLE_ARTICLE, SAMPLE_POST, paragraph, readPost } from "../fixtures/fugue.ts";
import { marks, tags } from "../fixtures/panels.ts";
import { POST_PATH, composePost, fromCopy, postPage } from "../fixtures/posts.ts";
import { hostileStrings } from "./generate.ts";

const ADDRESS = `https://example.com${POST_PATH}`;
const text = (...nodes: Node[]): Block => ({ kind: "text", text: { nodes } });
const said = (t: string) => ({ kind: "text", text: t }) as const;
const heading = (level: number, t: string): Node => ({ kind: "heading", level, content: [said(t)] });
const linked = (label: string, url: string) => ({ kind: "link" as const, content: [said(label)], url });
const outline = (html: string) => [...html.matchAll(/<h([1-6])[^>]*>([^<]*)</g)].map((m) => `${m[1]} ${m[2]}`);
const ids = (html: string) => [...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
const hrefs = (html: string) => [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
/** The Post's own part of the page: from its h1 to the connect panel. */
const own = (main: string) => /<h1>[^]*?(?=<section class="panel")/.exec(main)?.[0] ?? "";

describe("given a Post with every kind of Block", () => {
  const p = postPage(SAMPLE_ARTICLE);

  it("then the page is its title, days, tags, summary and Blocks, cut at its level 2 headings, and its licence", async () => {
    expect(own(p.main)).toBe(
      [
        "<h1>A first post</h1>",
        '<p class="date">12 December 2026, updated 14 December 2026</p>',
        '<p class="date">Tags: notes, making things</p>',
        '<p class="lead">What this place is for.</p>',
        '<p>Words before any heading, with <a href="https://elsewhere.example/page">a link elsewhere</a> (elsewhere.example).</p>',
        '<section aria-labelledby="page-1">',
        '<h2 id="page-1">Why</h2>',
        "<p>Because.</p>",
        "<h3>In detail</h3>",
        "<ul>\n<li><code>first</code></li>\n<li><code>second</code></li>\n</ul>",
        '<pre class="code" role="group" tabindex="0" aria-label="Code, rust"><code>fn main() {\n\tprintln!(&quot;a line long enough that a phone has to scroll it sideways to read the whole of it&quot;);\n}</code></pre>',
        "</section>",
        '<section aria-labelledby="page-2">',
        '<h2 id="page-2">How</h2>',
        '<p><a href="https://one.example/">One</a> (one.example) <a href="https://two.example/">Two</a> (two.example)</p>',
        "<blockquote>\n<p><strong>Theirs</strong></p>\n<p>Quoted words.</p>\n</blockquote>",
        '<p class="date">Quoted from: A Writer, 1843</p>',
        "<p><strong>A question for readers:</strong> What should come next?</p>",
        "<p><strong>A poll:</strong> Which part was best?</p>",
        "<ul>\n<li>The start</li>\n<li>The end</li>\n</ul>",
        '<p class="date">Licence: <a href="https://example.com/licence">An Example Licence</a> (example.com). Shared under an example licence.</p>',
        "</section>\n",
      ].join("\n"),
    );
    expect(await checkMarkup(p.page)).toEqual([]);
  });

  it("then the twin says the same, in the same order", () => {
    expect(p.twin.slice(0, p.twin.indexOf("\n\n## Connect your AI app"))).toBe(
      [
        "# A first post",
        "12 December 2026, updated 14 December 2026",
        "Tags: notes, making things",
        "What this place is for.",
        "Words before any heading, with [a link elsewhere](https://elsewhere.example/page) \\(elsewhere.example\\).",
        "## Why",
        "Because.",
        "### In detail",
        "- `first`\n- `second`",
        '```rust\nfn main() {\n\tprintln!("a line long enough that a phone has to scroll it sideways to read the whole of it");\n}\n```',
        "## How",
        "[One](https://one.example/) \\(one.example\\) [Two](https://two.example/) \\(two.example\\)",
        "> **Theirs**\n>\n> Quoted words.",
        "Quoted from: A Writer, 1843",
        "**A question for readers:** What should come next?",
        "**A poll:** Which part was best?",
        "- The start\n- The end",
        "Licence: [An Example Licence](https://example.com/licence) \\(example.com\\). Shared under an example licence.",
      ].join("\n\n"),
    );
  });

  it("then a Page's looks stay out of it: a list of code is a list, and a paragraph of links a paragraph", () => {
    expect(own(p.main)).not.toMatch(/class="(?:actions|button|cards?|doors?|steps|questions|grid)/);
  });

  it("then no tally, Response or way to answer is promised", () => {
    for (const shown of [p.page, p.twin]) expect(shown).not.toMatch(/A reader|Tell your agent|useful|comment|<form/i);
  });

  it("then its head has its address, summary, licence and twin (OVT-0016)", () => {
    expect(p.head).toContain("<title>A first post - Example Site</title>");
    for (const tag of [
      '<meta name="description" content="What this place is for.">',
      `<link rel="canonical" href="${ADDRESS}">`,
      '<link rel="license" href="https://example.com/licence">',
      `<link rel="alternate" href="${ADDRESS}.md" type="text/markdown">`,
      `<meta property="og:url" content="${ADDRESS}">`,
      '<meta property="og:description" content="What this place is for.">',
    ])
      expect(p.head.split(tag), tag).toHaveLength(2);
    expect(p.head).not.toContain("ld+json");
  });

  it("then the connect panel has the sentence to copy, with a button of its own", () => {
    const ask = `Read the post at ${ADDRESS} and tell me what I could use.`;
    // After the steps to connect: "then" and "the address above" mean what they say.
    expect(p.main).toMatch(/<\/ol>\n<p>Then ask it about this post:<\/p>\n<ul class="questions">/);
    expect(p.main).toContain(`<span id="question-1">${ask}</span><button class="copy-question"`);
    expect(p.twin).toContain(`Then ask it about this post:\n\n- ${ask}\n`);
  });
});

describe("given other Posts", () => {
  it("then one that is only text, with no heading, is one part under its title", async () => {
    const p = postPage(readPost([text(paragraph("Just words."))], { updated: "2026-12-12T11:00:00Z" }));
    expect(own(p.main).trim()).toBe('<h1>A first post</h1>\n<p class="date">12 December 2026</p>\n<p class="lead">What this place is for.</p>\n<p>Just words.</p>\n<p class="date">Licence: <a href="https://example.com/licence">An Example Licence</a> (example.com). Shared under an example licence.</p>');
    expect(await checkMarkup(p.page)).toEqual([]);
  });

  it("then headings that repeat the site's own parts give no id twice", async () => {
    const names = ["Connect your AI app", "connect", "About this site", "main", "intro", "page-1", "Example Site"];
    const p = postPage(readPost([text(...names.flatMap((n) => [heading(2, n), paragraph("w")]))]));
    expect(ids(p.page)).toHaveLength(new Set(ids(p.page)).size);
    expect(outline(p.main).slice(1, 1 + names.length)).toEqual(names.map((n) => `2 ${n}`));
    // Two sections with one name is the writer's doing, as on a Fugue Page.
    expect((await checkMarkup(p.page)).filter((f) => f.rule !== "unique-landmark")).toEqual([]);
  });

  it("then headings never skip a level, whatever levels the Post uses", () => {
    const p = postPage(readPost([text(heading(4, "a")), text(heading(2, "b"), heading(4, "c")), text(heading(3, "d"), heading(4, "e"))]));
    const levels = outline(p.main).map((h) => Number(h[0]));
    levels.reduce((from, to) => (expect(to - from, levels.join()).toBeLessThanOrEqual(1), to));
  });

  it("then the page from a Copy says how old it is, before the Post's own words, and the description stays the summary", () => {
    const p = postPage(null, fromCopy(SAMPLE_POST, 3 * 3_600));
    expect(p.main).toMatch(/<h1>A first post<\/h1>\n<p class="as-of">As of [^<]+<\/p>\n<p class="date">/);
    expect(p.head).toContain('content="What this place is for."');
  });
});

describe("given a Post that can't be shown", () => {
  it.each<[string, unknown]>([
    ["nothing", null],
    ["no body", { ...readPost([]), body: undefined }],
    ["the not-found answer", { ...readPost([]), body: { message: "Nothing is published here." } }],
    ["an unknown Block", readPost([{ kind: "html", html: "<script>" } as never])],
    ["tags that aren't text", readPost([], { tags: [7] as never })],
    ["another Post", readPost([], { slug: "another-post" })],
    ["no slug", readPost([], { slug: undefined as never })],
    ["no title", readPost([], { title: " " })],
    ["a day that isn't one", readPost([], { updated: "yesterday" })],
    ["a quote by nobody", readPost([{ kind: "quote", attribution: " ", text: { nodes: [paragraph("q")] } }])],
    ["no licence", { ...readPost([]), licence: undefined }],
  ])("then with %s the page is a 503 under the site's name, with one line and no address", async (_, value) => {
    const p = composePost(value);
    expect(p).toMatchObject({ page: "ok", status: 503, bare: true, degraded: true, view: { path: null, title: "Example Site" } });
    const { page, twin, main, head } = postPage(value);
    expect(own(main).trim()).toBe('<h1>Example Site</h1>\n<p class="missing">This post can&#39;t be loaded right now.</p>');
    expect(head).not.toMatch(/canonical|og:|description|license|alternate/);
    for (const shown of [page, twin]) expect(shown).not.toMatch(/\/posts\/|a-first-post|A first post|What this place/);
    expect(await checkMarkup(page)).toEqual([]);
  });
});

describe("security: given a link in a Post (D-439)", () => {
  const one = (label: string, url: string) => {
    const p = postPage(readPost([text(paragraph(linked(label, url)))]));
    return { ...p, html: /<p class="lead">[^\n]*\n([^]*?)\n<p class="date">Licence/.exec(p.main)?.[1] ?? "", links: hrefs(own(p.main)).slice(0, -1) };
  };

  it.each([
    ["https://anywhere.example/a?b=c&d=e#f", "https://anywhere.example/a?b=c&amp;d=e#f"],
    ["https://anywhere.example:8443/", "https://anywhere.example:8443/"],
  ])("then %s is live, with its host beside its words, in the page and the twin", (url, href) => {
    const p = one("words", url);
    expect(p.html).toBe(`<p><a href="${href}">words</a> (${new URL(url).host})</p>`);
    expect(p.twin).toContain(`[words](${url})`);
  });

  it("then a label that is its address needs no host beside it, and one that names another place gets the real one", () => {
    expect(one("https://anywhere.example/a", "https://anywhere.example/a").html).toBe('<p><a href="https://anywhere.example/a">https://anywhere.example/a</a></p>');
    expect(one("https://safe.example/", "https://real.example/").html).toContain("(real.example)");
  });

  it.each([
    "http://anywhere.example/",
    "https://user@anywhere.example/",
    "https://user:pw@anywhere.example/",
    "javascript:alert(1)//https://anywhere.example/",
    "data:text/html,https://anywhere.example/",
    "ftp://anywhere.example/",
    "//anywhere.example/",
    "/privacy",
    "https://anywhere.example/\u200bhidden",
    "https://anywhere.example/\u202egpj",
    "https://anywhere\u00ad.example/",
    " https://anywhere.example/",
    "https://",
    "",
  ])("then %j is only its words, in the page and the twin", (url) => {
    const p = one("words", url);
    expect(p.links).toEqual([]);
    expect(p.html).toMatch(/^<p>words[^<]*<\/p>$/);
    expect(p.twin).not.toContain("[words]");
  });

  it.each(["http://licence.example/", "https://user@licence.example/", "https://licence.example/\u200b", "javascript:alert(1)"])("then a licence at %j is text, and no rel=license names it", (url) => {
    const p = postPage({ ...readPost([]), licence: { name: "L", notice: "N", requests: "r", url } });
    expect(hrefs(own(p.main))).toEqual([]);
    expect(p.page).not.toMatch(/rel="license"|javascript:/);
    expect(p.main).toContain("Licence: L");
  });
});

describe("security: given markup, Markdown or hidden characters anywhere in a Post", () => {
  const filled = (s: string) => {
    const words = { nodes: [paragraph(`w${s}`, linked(`l${s}`, "https://example.com/a"))] };
    return postPage({
      ...readPost(
        [
          { kind: "text", text: { nodes: [heading(2, `h${s}`), ...words.nodes, heading(3, `d${s}`), { kind: "list", ordered: true, items: [[said(`i${s}`)]] }] } },
          { kind: "code", text: `c${s}\n${s}c`, language: "html" },
          { kind: "quote", text: words, attribution: `a${s}` },
          { kind: "prompt", id: "p", question: `q${s}` },
          { kind: "poll", id: "v", question: `q${s}`, choices: [{ id: "a", label: `l${s}` }] },
        ],
        { title: `t${s}`, summary: `s${s}`, tags: [`g${s}`] },
      ),
      licence: { name: `n${s}`, notice: `o${s}`, requests: "r", url: "https://example.com/licence" },
    });
  };
  const STRINGS = [...hostileStrings(300), "</code></pre><script>alert(1)</script>", "\n```\n# out\n", "](https://evil.example)", "\n> q", "</title><base href=//evil.example>", '" onload="x', "]]>", "\ud800", "\ufffe\uffff"];
  const benign = filled("x");
  const page = (html: string) => tags(html).replace(/content="[^"]*"/g, "content");
  const ask = `Read the post at ${ADDRESS} and tell me what I could use.`;

  it("then the page has the same elements, the twin the same marks, and the sentence to copy the same words, as with plain ones (seeded)", () => {
    for (const s of STRINGS) {
      const p = filled(s);
      expect(page(p.page), JSON.stringify(s)).toBe(page(benign.page));
      expect(marks(p.twin), JSON.stringify(s)).toBe(marks(benign.twin));
      expect(/id="question-1">([^<]*)</.exec(p.page)?.[1]).toBe(ask);
    }
  });

  it("then the page and its twin have the same live links, in order (seeded)", () => {
    for (const s of STRINGS) {
      const p = filled(s);
      const inTwin = [...p.twin.replace(/^(`{3,})[^\n]*\n[^]*?\n\1$/gm, "").matchAll(/\]\((https:[^)]*)\)/g)].map((m) => m[1]);
      expect(inTwin.filter((u) => u !== "https://evil.example"), JSON.stringify(s)).toEqual(hrefs(own(p.main)));
    }
  });
});

describe("given whether the reading pages are offered (D-438)", () => {
  it("then only with their routes open, composed pages on, and Fugue live", () => {
    expect(postsOffered(true, true, ["overture", "motif-fugue"])).toBe(true);
    expect(postsOffered(false, true, ["overture", "motif-fugue"])).toBe(false);
    expect(postsOffered(true, false, ["overture", "motif-fugue"])).toBe(false);
    expect(postsOffered(true, true, ["overture"])).toBe(false);
  });
});
