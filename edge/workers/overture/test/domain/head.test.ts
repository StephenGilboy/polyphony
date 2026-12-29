// OVT-0016 PR 1: what a page tells search engines and link previews, made
// from the finished page (D-453). Pure; the Worker's side is in
// test/head.test.ts and, for Fugue's Pages, test/compose/head.test.ts.
import { describe, expect, it } from "vitest";
import { chatPage, chatView } from "../../src/domain/chat-page.ts";
import { readPageText } from "../../src/domain/compose/own.ts";
import { type PageInput, composePage } from "../../src/domain/compose/page.ts";
import { framed } from "../../src/domain/compose/source.ts";
import { MAX_DESCRIPTION, addressOf, dataBlock, headOf, withPicture } from "../../src/domain/head.ts";
import { type Block, type PageView, homePage, homeView } from "../../src/domain/home.ts";
import { privacyPage, privacyView } from "../../src/domain/legal/privacy.ts";
import { termsPage, termsView } from "../../src/domain/legal/terms.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { RETENTION } from "../../src/shell/retention.ts";
import { NOW, own, pageInput, planned } from "../fixtures/compose.ts";
import { type PageItem, codeItem, h, linkTo, ol, p, pageAnswer, panelItem, quoteItem, textItem, ul } from "../fixtures/fugue-page.ts";
import { FAKE_ASSETS, sampleConfig } from "../fixtures/site.ts";

type Paragraph = Extract<Block, { kind: "paragraph" }>;
const CONFIG = sampleConfig();
const HOME = homeView(homePage(CONFIG, FAKE_ASSETS));
const words = (text: string, over: Partial<Paragraph> = {}): Block => ({ kind: "paragraph", inline: [{ kind: "text", text }], ...over });
/** A page whose intro is `blocks`. */
const saying = (blocks: readonly Block[], over: Partial<PageView> = {}): PageView => ({
  ...HOME,
  path: "/pages/x",
  layout: "chat",
  sections: [
    { id: "intro", level: 1, heading: "A page", place: "main", blocks },
    { id: "more", level: 2, heading: "More", place: "main", blocks: [words("Words of a later section.")] },
  ],
  ...over,
});
const descriptionOf = (view: PageView) => headOf(view)?.description ?? null;
const headHtml = (view: PageView) => renderPage(view).split("</head>")[0] ?? "";
const viewOf = (over: Partial<PageInput>): PageView => {
  const c = composePage(pageInput(over));
  if (c.page === "not_found") throw new Error("not found");
  return c.view;
};
/** A Page of Fugue's in the site's frame, with every Block shown. */
function fuguePage(place: "home" | "path", items: readonly PageItem[], over: Parameters<typeof pageAnswer>[1] = {}, madeAt: number | null = null): PageView {
  const text = readPageText(pageAnswer(items, over), []);
  if (text === null) throw new Error("not a Page");
  const answer = planned(items.map((i) => (i.type === "block" ? "own" : { kind: i.kind, read: { type: "answered", items: 1 }, value: { lines: ["A Panel's words."] } })));
  const frame = pageInput({ place, path: place === "home" ? "/" : "/pages/about", answer });
  return viewOf({ ...frame, ...framed(frame, { type: "page", text, madeAt }, NOW) });
}

describe("given any public page", () => {
  const chat = chatView(chatPage(CONFIG, null, FAKE_ASSETS));
  const legal = { "/privacy": privacyView(privacyPage(CONFIG, FAKE_ASSETS, RETENTION)), "/terms": termsView(termsPage(CONFIG, FAKE_ASSETS)) };

  it.each(Object.entries({ "/": HOME, "/chat": chat, ...legal }))("then %s has a title, one canonical address on the configured origin, and Open Graph's title, type, address and site name", (path, view) => {
    const head = headHtml(view);
    const address = `https://example.com${path}`;
    expect(head.match(/rel="canonical"/g)).toHaveLength(1);
    expect(head).toContain(`<link rel="canonical" href="${address}">`);
    expect(head).toContain(`<meta property="og:url" content="${address}">`);
    expect(head).toContain('<meta property="og:type" content="website">');
    expect(head).toContain('<meta property="og:site_name" content="Example Site">');
    expect(head).toContain('<meta property="og:image" content="https://example.com/connect/assets/preview.png?v=picture">');
    expect(head).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(/<meta property="og:title" content="([^"]+)">/.exec(head)?.[1]).toBe(/<title>([^<]+)<\/title>/.exec(head)?.[1]);
  });

  it("then only the home page carries the site's name and address as structured data", () => {
    expect(headHtml(HOME)).toContain('<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Example Site","url":"https://example.com/"}</script>');
    for (const view of [chat, ...Object.values(legal)]) expect(headHtml(view)).not.toContain("ld+json");
  });

  it("then the privacy notice and the terms are described by their opening, and a chat that isn't available by nothing", () => {
    expect(descriptionOf(legal["/privacy"])).toMatch(/^What this site collects/);
    expect(descriptionOf(legal["/terms"])).toMatch(/^These terms cover/);
    expect(descriptionOf(chat)).toBeNull();
  });

  it("then a page without a path of its own, as a draft's or the Owner's, has no tag at all", () => {
    const hidden: PageView = { ...HOME, path: null, description: "A secret.", links: [{ rel: "alternate", href: "/x" }] };
    expect(headHtml(hidden)).not.toMatch(/canonical|og:|twitter:|name="description"|ld\+json|alternate|secret/);
    expect(headHtml(hidden)).toContain("<title>Example Site</title>");
    expect(addressOf(hidden)).toBeNull();
  });

  it("then a page's own links stand in its head", () => {
    const links = [{ rel: "license", href: "https://example.com/l?a=1&b=2" }, { rel: "alternate", href: "/x.md", type: "text/markdown" }];
    expect(headHtml(saying([], { links }))).toContain('<link rel="license" href="https://example.com/l?a=1&amp;b=2">\n<link rel="alternate" href="/x.md" type="text/markdown">\n');
  });
});

describe("given a page's intro", () => {
  it("then its first paragraph of words is the description, as plain text on one line", () => {
    const styled: Block = {
      kind: "paragraph",
      role: "lead",
      inline: [{ kind: "text", text: " I build\n " }, { kind: "styled", tag: "strong", content: [{ kind: "styled", tag: "em", content: [{ kind: "text", text: "useful" }] }] }, { kind: "text", text: " \u00a0things, " }, { kind: "code", text: "x" }, { kind: "text", text: " and " }, { kind: "link", label: "links", href: "https://example.com" }],
    };
    expect(descriptionOf(saying([styled, words("Second.")]))).toBe("I build useful things, x and links");
  });

  it('then buttons, a date, an "as of" line, a note, the chat\'s offer, an aside and an empty paragraph are passed over', () => {
    const passed = [words("Go", { look: "buttons" }), words("2026", { role: "date" }), words("As of", { role: "as-of" }), words("Missing", { role: "missing" }), words("Ask", { role: "chat-offer" }), words("Nothing has been published yet.", { aside: true }), words(" \n ")];
    expect(descriptionOf(saying([...passed, words("The words.")]))).toBe("The words.");
    expect(descriptionOf(saying(passed))).toBeNull();
    expect(headHtml(saying(passed))).not.toContain("description");
  });

  it("then a page that names its own text is described by that, cut the same way", () => {
    expect(descriptionOf(saying([words("The words.")], { description: " A summary.\n" }))).toBe("A summary.");
    expect(descriptionOf(saying([], { description: `One. ${"x".repeat(300)}` }))).toBe("One.");
  });

  it("then a text of exactly the longest length is whole, and one over it is cut after its last whole sentence", () => {
    const whole = `First sentence. ${"a".repeat(MAX_DESCRIPTION - 16)}`;
    expect([...whole]).toHaveLength(MAX_DESCRIPTION);
    expect(descriptionOf(saying([words(whole)]))).toBe(whole);
    expect(descriptionOf(saying([words(`${whole}a`)]))).toBe("First sentence.");
    expect(descriptionOf(saying([words(`She said "Yes." Then ${"b ".repeat(200)}`)]))).toBe('She said "Yes."');
    const ends = `${"c".repeat(MAX_DESCRIPTION - 1)}.`;
    expect(descriptionOf(saying([words(`${ends} More.`)]))).toBe(ends);
  });

  it("then a long text without a whole sentence is cut at a word, with an ellipsis, and never inside a character", () => {
    const said = descriptionOf(saying([words("word ".repeat(100))])) ?? "";
    expect(said).toMatch(/^(word )+word…$/);
    expect([...said].length).toBeLessThanOrEqual(MAX_DESCRIPTION);
    expect(descriptionOf(saying([words("😀".repeat(300))]))).toBe(`${"😀".repeat(MAX_DESCRIPTION - 1)}…`);
  });
});

describe("given a Page of Fugue's", () => {
  it("then its first paragraph describes it, and its title and the site's name are its title", () => {
    const view = fuguePage("path", [textItem(p("I build software."), h(2, "Later"), p("More."))], { slot: null, title: "About me" });
    expect(headOf(view)).toMatchObject({ title: "About me - Example Site", description: "I build software.", address: "https://example.com/pages/about", website: null });
  });

  it.each<[string, PageItem[], string | null]>([
    ["a Panel", [panelItem("fugue.latest"), textItem(p("After it."))], null],
    ["a heading", [textItem(h(2, "Heading"), p("Under it."))], null],
    ["a quote", [quoteItem("Someone", p("Quoted words.")), textItem(p("The words."))], "The words."],
    ["a list", [textItem(ul("one"), ol("two"), p("The words."))], "The words."],
    ["code", [codeItem("x = 1"), textItem(p("The words."))], "The words."],
  ])("then one that opens with %s is described only by a paragraph of its intro", (_, items, said) => {
    expect(descriptionOf(fuguePage("path", items, { slot: null }))).toBe(said);
  });

  it("then a home Page's title is the title of /, never its headline, and the paragraph under the headline describes it", () => {
    const view = fuguePage("home", [textItem(h(2, "Look around."), p("I'm Example Owner."), p(linkTo("Go", "https://example.com/x")))], { title: "Example Site" });
    expect(headOf(view)).toMatchObject({ title: "Example Site", description: "I'm Example Owner.", address: "https://example.com/" });
  });

  it("then the one that is the home page has the address of / wherever it is read, and any other its own", () => {
    expect(headOf(fuguePage("path", [textItem(p("Words."))], { slot: "home" }))).toMatchObject({ address: "https://example.com/", website: null });
    expect(headOf(fuguePage("path", [textItem(p("Words."))], { slot: null }))?.address).toBe("https://example.com/pages/about");
  });

  it("then a saved copy is described by its words, never by its date", () => {
    expect(descriptionOf(fuguePage("path", [textItem(p("I build software."))], { slot: null }, NOW - 7_200))).toBe("I build software.");
  });
});

describe("given what a page's own picture says (OVT-0016)", () => {
  const PICTURE = { version: "abc", alt: "Words on it" };

  it("then a Page's is its title and the Owner's name, and the page names it at its own address with .png", () => {
    const view = fuguePage("path", [textItem(p("Words."))], { slot: null, title: "About me" });
    expect(view.pictured).toEqual({ title: "About me", small: "Example Owner" });
    expect(headOf(withPicture(view, PICTURE))?.picture).toEqual({ address: "https://example.com/pages/about.png?v=abc", alt: "Words on it", own: true });
    expect(headOf(view)?.picture).toEqual(headOf(HOME)?.picture);
  });

  it("then the home Page read at its slug keeps the site's picture, as its address is /", () => {
    const view = fuguePage("path", [textItem(p("Words."))], { slot: "home", title: "Home" });
    expect(view.pictured?.title).toBe("Home");
    expect(headOf(withPicture(view, PICTURE))?.picture).toEqual(headOf(HOME)?.picture);
  });

  it("then /, a page that can't be shown and the site's other pages have none", () => {
    const gone = (type: "paused" | "unknown") => viewOf({ place: "path", path: "/pages/about", own: [own("motif", "x")], head: { origin: "motif", title: "Secret title", heading: "Secret", blocks: [] }, answer: { type } });
    for (const view of [HOME, fuguePage("home", [textItem(p("Words."))], { title: "Home" }), gone("paused"), gone("unknown"), privacyView(privacyPage(CONFIG, FAKE_ASSETS, RETENTION))]) expect(view.pictured).toBeUndefined();
    const titled = (over: Partial<PageInput>) => viewOf({ place: "path", path: "/pages/about", head: { origin: "motif", title: "A title", heading: "A title", blocks: [] }, answer: { type: "unplanned" }, ...over });
    // Nothing of it shows, so it is a 503; and a title from the site's config is no Page's.
    for (const view of [titled({}), titled({ head: { origin: "config", title: "A title", heading: "A title", blocks: [] }, own: [own("config", "x")] })]) expect(view.pictured).toBeUndefined();
    expect(titled({ own: [own("motif", "x")] }).pictured?.title).toBe("A title");
  });
});

describe("given / with none of the Owner's words", () => {
  const head = (blocks: readonly Block[]) => ({ origin: "config" as const, title: "Example Site", heading: "Example Site", blocks });

  it.each(["not_asked", "paused", "unknown", "unplanned"] as const)("then while Cadence's word is %s it is described by the config's sentence if it shows one, else by nothing, with every other tag", (type) => {
    expect(descriptionOf(viewOf({ head: head([words("The config's sentence.", { role: "lead" })]), answer: { type } }))).toBe("The config's sentence.");
    // As from OVT-0011 PR 7, with no sentence in the config.
    const bare = viewOf({ head: head([]), answer: { type } });
    expect(headOf(bare)).toMatchObject({ description: null, title: "Example Site", address: "https://example.com/", website: { name: "Example Site" } });
    expect(headHtml(bare)).not.toContain("description");
  });
});

describe("given a /pages/ page that can't be shown", () => {
  it.each(["paused", "unknown"] as const)("then while Cadence's word is %s its 503 has no tag", (type) => {
    const c = composePage(pageInput({ place: "path", path: "/pages/about", own: [own("motif", "x")], head: { origin: "motif", title: "Secret title", heading: "Secret", blocks: [words("Secret words.")] }, answer: { type } }));
    if (c.page === "not_found") throw new Error("not found");
    expect([c.status, headOf(c.view)]).toEqual([503, null]);
    expect(renderPage(c.view)).not.toMatch(/Secret|canonical|og:/);
  });
});

describe("security: given text in structured data", () => {
  it("then none can end the block, and it reads back as it was", () => {
    const value = { name: "</script><script>alert(1)</script><!-- & \u2028\u2029 \"'\\" };
    const inside = dataBlock(value).slice('<script type="application/ld+json">'.length, -"</script>".length);
    expect(inside).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(inside)).toEqual(value);
  });
});
