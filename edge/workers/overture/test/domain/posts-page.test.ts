// The list at /posts and its twin (FUG-0010, D-438), pure, and the links to
// it: the footer's on every page, and the ones in the home page's Latest
// Panel. Outcomes are handed in here; test/compose/posts.test.ts has
// Counterpoint's own.
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { chatPage, chatView } from "../../src/domain/chat-page.ts";
import { latestKind } from "../../src/domain/compose/panels/latest.ts";
import { draftPage } from "../../src/domain/draft-page.ts";
import { CONNECT_PAGE, homePage, homeView } from "../../src/domain/home.ts";
import { privacyPage, privacyView } from "../../src/domain/legal/privacy.ts";
import { termsPage, termsView } from "../../src/domain/legal/terms.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { FEATURED, type LatestItem, NEVER_PUBLISHED, RICH_NOTE, latest, note, paragraph, post } from "../fixtures/fugue.ts";
import { marks, panelPage, tags } from "../fixtures/panels.ts";
import { OFFERED, composePosts, fromCopy, postsPage } from "../fixtures/posts.ts";
import { FAKE_ASSETS, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const LEAD = "Posts by Example Owner, newest first.";
const NEWEST = "These are the newest posts. Older posts keep their address.";
const [NEVER, NONE] = ["Nothing has been published yet.", "There are no posts in this list right now."];
const FEEDS = '<p>Your AI app can read these too, and so can a feed reader: <a href="/feed.xml">Atom</a> or <a href="/feed.json">JSON Feed</a>.</p>';
const LICENCE = '<p class="date">Licence: <a href="https://example.com/licence">An Example Licence</a> (example.com). Shared under an example licence.</p>';
const SECOND = post({ slug: "second-post", title: "The second", summary: "More of it.", feed_at: "2026-12-18T23:59:59Z" });
/** The list's own part of the page: from its h1 to the connect panel. */
const own = (main: string) => /<h1>[^]*?(?=\n<section class="panel")/.exec(main)?.[0] ?? "";
const titles = (main: string) => [...main.matchAll(/<h2><a class="alone" href="\/posts\/([^"]*)">/g)].map((m) => m[1]);
const footer = (html: string) => /<footer[^]*<\/footer>/.exec(html)?.[0] ?? "";

describe("given a list with Posts", () => {
  const p = postsPage(latest(SECOND, RICH_NOTE, FEATURED, post()));

  it("then the page is dated rows, newest first as Fugue gives them, each title linked to its Post, and says that they are the newest", async () => {
    expect(own(p.main)).toBe(
      [
        "<h1>Posts</h1>",
        `<p class="lead">${LEAD}</p>`,
        FEEDS,
        '<ol class="log">',
        '<li>\n<p class="date">18 December 2026</p>\n<div>\n<h2><a class="alone" href="/posts/second-post">The second</a></h2>\n<p>More of it.</p>\n</div>\n</li>',
        '<li>\n<p class="date">12 December 2026</p>\n<div>\n<h2><a class="alone" href="/posts/a-first-post">A first post</a></h2>\n<p>What this place is for.</p>\n</div>\n</li>',
        "</ol>",
        `<p>${NEWEST}</p>`,
        LICENCE,
      ].join("\n"),
    );
    expect(await checkMarkup(p.page)).toEqual([]);
  });

  it("then the twin says the same, in the same order", () => {
    expect(p.twin.slice(0, p.twin.indexOf("\n\n## Connect your AI app"))).toBe(
      [
        "# Posts",
        LEAD,
        "Your AI app can read these too, and so can a feed reader: [Atom](/feed.xml) or [JSON Feed](/feed.json).",
        "## [The second](/posts/second-post)",
        "18 December 2026",
        "More of it.",
        "## [A first post](/posts/a-first-post)",
        "12 December 2026",
        "What this place is for.",
        NEWEST,
        "Licence: [An Example Licence](https://example.com/licence) \\(example.com\\). Shared under an example licence.",
      ].join("\n\n"),
    );
  });

  it("then its head has its address, licence and twin, and its lead is the description (OVT-0016)", () => {
    expect(p.head).toContain("<title>Posts - Example Site</title>");
    for (const tag of [`<meta name="description" content="${LEAD}">`, '<link rel="canonical" href="https://example.com/posts">', '<link rel="license" href="https://example.com/licence">', '<link rel="alternate" href="https://example.com/posts.md" type="text/markdown">'])
      expect(p.head.split(tag), tag).toHaveLength(2);
  });

  it("then the connect panel has no sentence about one post", () => {
    for (const shown of [p.page, p.twin]) {
      expect(shown).toContain("Connect your AI app");
      expect(shown).not.toMatch(/about this post|tell me what I could use/);
    }
  });
});

describe("given what is in the list", () => {
  const notes = (n: number): LatestItem[] => Array.from({ length: n }, () => note(paragraph("A Note.")));

  it.each<[string, unknown, readonly string[], string]>([
    ["nothing ever published", NEVER_PUBLISHED, [], NEVER],
    ["one Post", latest(post()), ["a-first-post"], NEWEST],
    ["Notes in front of a Post", latest(...notes(9), post()), ["a-first-post"], NEWEST],
    ["only Notes", latest(...notes(10)), [], NONE],
    ["only entries that are gone (superseded, unpublished or turned off)", latest(), [], NONE],
    ["only a featured Response", latest(FEATURED), [], NONE],
  ])("then with %s it shows the Posts there are and its one line, under the lead, and claims nothing more", async (_, value, slugs, line) => {
    const { main, twin, head, page } = postsPage(value);
    expect(titles(main)).toEqual(slugs);
    expect(main.includes('class="log"')).toBe(slugs.length > 0);
    for (const l of [NEVER, NONE, NEWEST]) for (const shown of [main, twin]) expect(shown.includes(l), l).toBe(l === line);
    for (const shown of [main, twin]) expect(shown).toContain(LEAD);
    expect(head).toContain(`<meta name="description" content="${LEAD}">`);
    expect(await checkMarkup(page)).toEqual([]);
  });

  it("then an empty list from a Copy says how old it is, as one with Posts does", () => {
    for (const value of [NEVER_PUBLISHED, latest(post())]) {
      const p = postsPage(null, fromCopy(value, 3 * 3_600, "fugue.latest"));
      expect(p.main).toMatch(/<h1>Posts<\/h1>\n<p class="as-of">As of [^<]+<\/p>\n<p class="lead">/);
      expect(p.head).toContain(`content="${LEAD}"`);
    }
  });
});

describe("given an answer that isn't a list of items", () => {
  it.each<[string, unknown]>([
    ["nothing", null],
    ["no items", { ...latest(), body: {} }],
    ["an item of an unknown kind", latest({ kind: "advert" } as unknown as LatestItem)],
    ["a Post without a title", latest(post({ title: " " }))],
    ["a day that isn't one", latest(post({ feed_at: "today" }))],
    ["a Note the home page couldn't show", latest(post(), note({ kind: "html" } as never))],
    ["no licence", { ...latest(post()), licence: undefined }],
    ["a slug with a slash", latest(post({ slug: "a/b" }))],
    ["a slug that leaves its folder", latest(post({ slug: ".." }))],
    ["a slug with markup", latest(post({ slug: '"><b>' }))],
    ["no slug", latest(post({ slug: undefined as never }))],
  ])("then with %s the page is a 503 with one line, never an empty list", async (_, value) => {
    expect(composePosts(value)).toMatchObject({ page: "ok", status: 503, bare: true, view: { path: null, title: "Example Site" } });
    const { page, twin, main, head } = postsPage(value);
    expect(own(main)).toBe('<h1>Example Site</h1>\n<p class="missing">The posts can&#39;t be loaded right now.</p>');
    expect(head).not.toMatch(/canonical|og:|description|license|alternate/);
    for (const shown of [page, twin]) for (const l of [NEVER, NONE, NEWEST, LEAD]) expect(shown).not.toContain(l);
    expect(await checkMarkup(page)).toEqual([]);
  });
});

describe("security: given markup, Markdown or hidden characters in a Post's title or summary", () => {
  const filled = (s: string) => postsPage(latest(post({ title: `t${s}`, summary: `s${s}` }), post({ slug: "b", title: `u${s}` })));
  const STRINGS = [...hostileStrings(300), "](https://evil.example)", "](/posts/other)", "https://evil.example www.evil.example", "\n# out\n", '" onload="x', "\ud800", "\u202e"];
  const benign = filled("x");

  it("then the page has the same elements, the twin the same marks, and both the same links, as with plain ones (seeded)", () => {
    const page = (html: string) => tags(html).replace(/content="[^"]*"/g, "content");
    for (const s of STRINGS) {
      const p = filled(s);
      expect(page(p.page), JSON.stringify(s)).toBe(page(benign.page));
      expect(marks(p.twin), JSON.stringify(s)).toBe(marks(benign.twin));
      expect(titles(p.main)).toEqual(["a-first-post", "b"]);
      expect([...p.twin.replace(/\\[^]/g, "").matchAll(/\]\((\/posts[^)]*)\)/g)].map((m) => m[1])).toEqual(["/posts/a-first-post", "/posts/b", "/posts"]);
    }
  });
});

describe("given the home page's Latest Panel", () => {
  const items = latest(RICH_NOTE, FEATURED, post());

  it("then with the reading pages offered each Post's title is its link, and All posts comes last", async () => {
    const p = panelPage("fugue.latest", items, true);
    expect(p.html).toMatch(/<h3><a class="alone" href="\/posts\/a-first-post">A first post<\/a><\/h3>\n<p class="date">12 December 2026<\/p>\n<p>What this place is for.<\/p>\n<p><a class="alone" href="\/posts">All posts<\/a><\/p>$/);
    expect(p.md).toMatch(/### \[A first post\]\(\/posts\/a-first-post\)\n\n12 December 2026\n\nWhat this place is for\.\n\n\[All posts\]\(\/posts\)$/);
    expect(p.html.match(/<a class="alone" href="\//g)).toHaveLength(2);
    expect(await checkMarkup(p.page)).toEqual([]);
  });

  it("then without them it links to none, and the words are the same", () => {
    const p = panelPage("fugue.latest", items);
    expect(`${p.html}${p.md}`).not.toMatch(/\/posts|All posts/);
    expect(p.html).toContain("<h3>A first post</h3>");
  });

  it("then one with nothing to show is left out, with no All posts by itself", () => {
    for (const value of [NEVER_PUBLISHED, latest(), latest(FEATURED)]) expect(panelPage("fugue.latest", value, true).shown).toBe(false);
  });

  it("then its empty line says that nothing was published only when nothing ever was", () => {
    const { empty } = latestKind([], true);
    expect([NEVER_PUBLISHED, latest(), latest(FEATURED), { body: { items: [], cursor: null } }].map(empty)).toEqual([NEVER, NONE, NONE, NEVER]);
  });
});

describe("given every page's footer", () => {
  const config = sampleConfig();
  const views = (postsPageOn: boolean) => ({
    "/": homeView(homePage(config, FAKE_ASSETS, { ...OFFERED, postsPage: postsPageOn })),
    "/chat": chatView(chatPage(config, null, FAKE_ASSETS, CONNECT_PAGE, postsPageOn)),
    "/privacy": privacyView(privacyPage(config, FAKE_ASSETS, [], postsPageOn)),
    "/terms": termsView(termsPage(config, FAKE_ASSETS, postsPageOn)),
    "/draft/": draftPage({ draft: "not_found" }, { origin: config.origin, siteName: config.siteName, assets: FAKE_ASSETS, postsPage: postsPageOn }).view,
  });

  it("then it has Posts, once and first, only while the reading pages are offered", () => {
    for (const [path, view] of Object.entries(views(true))) {
      expect(footer(renderPage(view)), path).toMatch(/<ul>\n<li><a href="\/posts">Posts<\/a><\/li>\n<li><a href="\/privacy">/);
      expect(renderMarkdownPage(view).split("- [Posts](/posts)"), path).toHaveLength(2);
    }
    for (const [path, view] of Object.entries(views(false))) expect(renderPage(view) + renderMarkdownPage(view), path).not.toContain("/posts");
  });

  it("then a reading page has it too, also as a 503", () => {
    for (const value of [latest(), null]) expect(footer(postsPage(value).page)).toContain('<a href="/posts">Posts</a>');
  });
});
