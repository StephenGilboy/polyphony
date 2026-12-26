// The home page's headline and its doors (OVT-0017, D-455). Pure: both come
// from the shape of a Page's own words, over what shows.
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { linkPlaces } from "../../src/domain/chat/places.ts";
import { readPageText } from "../../src/domain/compose/own.ts";
import { type PageInput, composePage } from "../../src/domain/compose/page.ts";
import type { PageView } from "../../src/domain/home.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { type PanelSpec, own, pageInput, planned } from "../fixtures/compose.ts";
import { type Node, type PageItem, SAMPLE_ABOUT, SAMPLE_NEWCOMERS, door, h, linkTo, p, pageAnswer, panelItem, textItem, ul } from "../fixtures/fugue-page.ts";
import { SAMPLE_LINKS, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const PLACES = linkPlaces(sampleConfig());
const HEAD = "Look around, or ask me something.";
const NUMBERS = [{ value: "12", label: "changes merged" }];
const LATEST: PanelSpec = { kind: "fugue.latest", read: { type: "answered", items: 1 }, value: { lines: ["A post"] } };

function show(answered: ReturnType<typeof pageAnswer> | readonly PageItem[], over: Partial<PageInput> = {}, latest: PanelSpec = LATEST) {
  const page = readPageText("body" in answered ? answered : pageAnswer(answered), PLACES);
  if (page === null) throw new Error("not a page");
  const answer = planned(page.blocks.map((b) => (b.type === "own" ? "own" : b.kind === "fugue.latest" ? latest : (b.kind as "site.chat"))));
  const composed = composePage(pageInput({ own: page.own.map((items) => ({ origin: "motif", items })), answer, numbers: NUMBERS, ...over }));
  if (composed.page === "not_found") throw new Error("not found");
  return { view: composed.view, status: composed.status, html: renderPage(composed.view), md: renderMarkdownPage(composed.view) };
}
const h1 = (html: string) => [...html.matchAll(/<h1[^>]*>([^]*?)<\/h1>/g)].map((m) => m[1]);
/** The headings of each run of doors, in order. */
const doors = (v: PageView) => {
  const runs: string[][] = [];
  v.sections.forEach((s, i) => {
    if (s.door !== true) return;
    if (v.sections[i - 1]?.door !== true) runs.push([]);
    runs.at(-1)?.push(s.heading);
  });
  return runs;
};
const hrefs = (html: string) => [...html.matchAll(/ href="([^"]*)"/g)].map((m) => m[1]);
const button = (url = "https://example.com/chat") => p(linkTo("Go in", url));

describe("given a home Page that starts with a heading at level 2", () => {
  it("then those words are the h1, with the site's name above it, and the text goes on in the intro", async () => {
    const s = show([textItem(h(2, HEAD), p("I'm Example."), p("More."), h(2, "Next"), p("a"))], { links: SAMPLE_LINKS });
    expect(s.html).toContain(`<div class="intro">\n<p class="name">Example Site</p>\n<h1>${HEAD}</h1>\n<p class="lead">I&#39;m Example.</p>\n<p>More.</p>\n<nav class="links"`);
    expect(s.md.startsWith(`Example Site\n\n# ${HEAD}\n\nI'm Example.\n\nMore.\n\n- [Blog]`)).toBe(true);
    expect(s.view.sections.map((x) => x.id)).toEqual(["intro", "connect", "page-1", "about-site"]);
    expect(s.view.title).toBe("Example Site");
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it.each<[string, readonly PageItem[]]>([
    ["a Text with nothing to read before it", [textItem(p(" ")), textItem(h(2, HEAD), p("a"))]],
    ["nothing after it", [textItem(h(2, HEAD))]],
    ["a Panel that shows nothing before it", [panelItem("fugue.latest"), textItem(h(2, HEAD), p("a"))]],
  ])("then the same with %s", (_, items) => {
    const s = show(items, {}, { kind: "fugue.latest", read: { type: "refused" } });
    expect(s.view.sections[0]).toMatchObject({ level: 1, heading: HEAD, name: "Example Site" });
    expect(h1(s.html)).toEqual([HEAD]);
  });

  it.each<[string, readonly PageItem[]]>([
    ["a paragraph first", [textItem(p("Words."), h(2, HEAD))]],
    ["a deeper heading first", [textItem(h(3, HEAD), p("a"))]],
    ["a Panel that shows first", [panelItem("fugue.latest"), textItem(h(2, HEAD))]],
    ["a part of the site first", [panelItem("site.mcp_url"), textItem(h(2, HEAD))]],
    ["the numbers first", [panelItem("site.numbers"), textItem(h(2, HEAD))]],
  ])("then with %s the h1 stays the site's name and nothing stands above it", (_, items) => {
    const s = show(items, { outcomeOf: () => ({ type: "fresh" }) });
    expect(h1(s.html)).toEqual(["Example Site"]);
    expect(s.html).not.toContain('class="name"');
    expect(s.md).toContain(`# ${HEAD}`);
  });

  it("then at /pages/<slug> it is an ordinary section, and the h1 stays the Page's title", () => {
    const s = show([textItem(h(2, HEAD), p("a"))], { place: "path", head: { origin: "motif", title: "T", heading: "The title", blocks: [] } });
    expect(h1(s.html)).toEqual(["The title"]);
    expect(s.html).toContain(`<h2 id="page-1">${HEAD}</h2>`);
  });

  it("then the config's own sections are never a headline", () => {
    expect(h1(show([], { own: [own("config", "a")], answer: { type: "not_asked" } }).html)).toEqual(["Example Site"]);
  });
});

describe("given sections that are one paragraph and one button", () => {
  const [a, b, c] = [door("A", "Words a.", "https://example.com/a"), door("B", "Words b.", "https://example.com/b"), door("C", "Words c.", "https://example.com/c")];
  const start = p("Intro.");

  it.each<[string, readonly PageItem[], readonly (readonly string[])[]]>([
    ["one alone", [textItem(start, ...a)], []],
    ["two", [textItem(start, ...a, ...b)], [["A", "B"]]],
    ["three, in Texts of their own", [textItem(start), textItem(...a), textItem(...b), textItem(...c)], [["A", "B", "C"]]],
    ["five", [textItem(start, ...a, ...b, ...c, ...a, ...b)], [["A", "B", "C", "A", "B"]]],
    ["the numbers right after the last, which join it", [textItem(start, ...a, ...b, ...c), panelItem("site.numbers")], [["A", "B"]]],
    ["the numbers right after the second of two", [textItem(start, ...a, ...b), panelItem("site.numbers")], []],
    ["a Panel between", [textItem(start, ...a, ...b), panelItem("fugue.latest"), textItem(...c)], [["A", "B"]]],
    ["a Panel between two", [textItem(start, ...a), panelItem("fugue.latest"), textItem(...b)], []],
    ["another section between two pairs", [textItem(start, ...a, ...b, h(2, "Other"), p("Words."), ...c, ...a)], [["A", "B"], ["C", "A"]]],
    ["the headline before them", [textItem(h(2, HEAD), start, ...a, ...b)], [["A", "B"]]],
  ])("then with %s the runs are right", (_, items, runs) => {
    const s = show(items);
    expect(doors(s.view)).toEqual(runs);
    expect(s.html.split('<div class="doors">')).toHaveLength(runs.length + 1);
  });

  it.each<[string, readonly Node[]]>([
    ["two links", [h(2, "X"), p("Words."), p(linkTo("One", "https://example.com/1"), " ", linkTo("Two", "https://example.com/2"))]],
    ["two paragraphs", [h(2, "X"), p("Words."), p("More."), button()]],
    ["a list", [h(2, "X"), ul("Words."), button()]],
    ["a button first", [h(2, "X"), button(), p("Words.")]],
    ["two buttons and no words", [h(2, "X"), button(), button()]],
    ["a paragraph after the button", [h(2, "X"), p("Words."), button(), p("More.")]],
    ["words with a link in place of the button", [h(2, "X"), p("Words."), p("Or see ", linkTo("the chat", "https://example.com/chat"), " first.")]],
    ["words only", [h(2, "X"), p("Words.")]],
    ["a deeper heading", [h(2, "X"), h(3, "Y"), p("Words."), button()]],
  ])("then one with %s is no door", (_, nodes) => {
    expect(doors(show([textItem(start, ...a, ...b, ...nodes)]).view)).toEqual([["A", "B"]]);
    expect(doors(show([textItem(start, ...a, ...nodes)]).view)).toEqual([]);
  });

  it("then each is still a section with its own name, in one plain div, and the twin is as without doors", async () => {
    const s = show([textItem(start, ...a, ...b)]);
    expect(s.html).toContain('<div class="doors">\n<section aria-labelledby="page-1">\n<h2 id="page-1">A</h2>\n<p>Words a.</p>\n<p class="actions"><a class="action primary" href="https://example.com/a">Go to A</a></p>\n</section>\n<section aria-labelledby="page-2">');
    expect(s.md).toMatch(/\n\n## A\n\nWords a\.\n\n\[Go to A\]\(https:\/\/example\.com\/a\)[^\n]*\n\n## B\n\nWords b\./);
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then they are doors on any Page", () => {
    expect(doors(show([textItem(start, ...a, ...b)], { place: "path", head: { origin: "motif", title: "T", heading: "T", blocks: [] } }).view)).toEqual([["A", "B"]]);
  });

  it("then a Panel after them shows under them and leaves them as they are", () => {
    const [without, after] = [show([textItem(start, ...a, ...b)]).html, show([textItem(start, ...a, ...b), panelItem("fugue.latest")]).html];
    const run = (html: string) => /<div class="doors">[^]*?\n<\/div>/.exec(html)?.[0];
    expect(run(after)).toBe(run(without));
    expect(after).toMatch(/<\/section>\n<\/div>\n<section aria-labelledby="panel-1">/);
  });
});

describe("security: given a hostile headline or door", () => {
  it("then a door to a place the site doesn't name has no button and is no door", () => {
    const s = show([textItem(p("Intro."), ...door("A", "Words.", "https://example.com/a"), ...door("B", "Words.", "https://evil.example/b"))]);
    expect(doors(s.view)).toEqual([]);
    expect(hrefs(s.html).filter((x) => x?.includes("evil"))).toEqual([]);
    expect(s.html).toContain("Go to B (evil.example)");
  });

  it("then its words are text in the HTML, and the twin makes no link of an address in them", async () => {
    for (const x of [...hostileStrings(80, 17), "See https://evil.example/a or www.evil.example"]) {
      const s = show([textItem(h(2, `x${x}`), p("Lead."), ...door(`a${x}`, `b${x}`, "https://example.com/a"), ...door(`c${x}`, `d${x}`, "https://example.com/b"))]);
      expect(h1(s.html)).toHaveLength(1);
      expect(h1(s.html)[0]).not.toMatch(/[<>"]/);
      expect(hrefs(s.html).filter((l) => l?.includes("evil"))).toEqual([]);
      expect(s.md.replace(/\\[^]/g, "")).not.toMatch(/^#+ .*(https:\/\/evil|www\.evil)/m);
      expect((await checkMarkup(s.html)).filter((f) => f.rule !== "unique-landmark"), x).toEqual([]);
    }
  });
});

describe("security: given a site's name that holds markup", () => {
  it("then above the headline it is text, in the HTML and in the twin", () => {
    const s = show([textItem(h(2, HEAD), p("Lead."))], { siteName: "A & <b>B</b> [c](https://evil.example)" });
    expect(s.html).toContain('<p class="name">A &amp; &lt;b&gt;B&lt;/b&gt; [c](https://evil.example)</p>');
    const name = s.md.slice(0, s.md.indexOf(`# ${HEAD.slice(0, 11)}`));
    expect(name).toContain("A \\& \\<b\\>B");
    expect(name.replace(/\\[^]/g, "")).not.toMatch(/[<[\]]/);
  });
});

describe("given the newcomers' home Page and its plain page (OVT-0017)", () => {
  const about: Partial<PageInput> = { place: "path", head: { origin: "motif", title: "About my work - Example Site", heading: "About my work", blocks: [] } };

  it("then its twin has the headings, words and links in the Page's order", async () => {
    const s = show(SAMPLE_NEWCOMERS);
    expect([...s.md.matchAll(/^#{1,2} (.*)$/gm)].map((m) => m[1])).toEqual([HEAD, "Ask about my work", "Bring your own AI", "Just read", "The work itself", "Four principles", "Connect your AI app", "About this site"]);
    expect([...s.html.matchAll(/<h[12][^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([...s.md.matchAll(/^#{1,2} (.*)$/gm)].map((m) => m[1]));
    expect([...s.md.matchAll(/\]\((https:[^)]*)\)/g)].map((m) => m[1])).toEqual(["https://example.com/chat", "https://example.com/#connect", "https://example.com/pages/about", "https://example.com/source"]);
    expect(doors(s.view)).toEqual([["Ask about my work", "Bring your own AI", "Just read"]]);
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then the second door's place on the page is there, and also when only the Panel read fails", () => {
    for (const over of [{}, { answer: { type: "unplanned" } as const }]) {
      const { html } = show(SAMPLE_NEWCOMERS, over);
      expect(hrefs(html)).toContain("https://example.com/#connect");
      expect(html.split(' id="connect"')).toHaveLength(2);
    }
  });

  it("then links alone lead to the plain page and back, neither through the chat", () => {
    expect(hrefs(show(SAMPLE_NEWCOMERS).html)).toContain("https://example.com/pages/about");
    expect(hrefs(show(SAMPLE_ABOUT, about).html)).toContain("https://example.com/");
  });

  it.each(["paused", "unknown", "not_asked"] as const)("security: then with the answer %s no headline and no door shows, the connect section and the chat stay, and the plain page is a 503", (type) => {
    const s = show(SAMPLE_NEWCOMERS, { answer: { type } });
    expect(doors(s.view)).toEqual([]);
    expect(h1(s.html)).toEqual(["Example Site"]);
    for (const out of [s.html, s.md]) for (const word of [HEAD, "Just read"]) expect(out).not.toContain(word);
    expect(s.html).toContain('id="connect"');
    expect([s.status, show(SAMPLE_ABOUT, { ...about, answer: { type } }).status]).toEqual([200, 503]);
  });
});
