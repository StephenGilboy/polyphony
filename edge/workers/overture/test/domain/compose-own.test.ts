// A Fugue Page's own words as this site's sections (OVT-0011, D-383, D-402).
// Pure: the outcomes are handed in, and test/compose runs the same with
// Counterpoint's own.
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import type { PageBlock } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { linkPlaces } from "../../src/domain/chat/places.ts";
import { readPageText } from "../../src/domain/compose/own.ts";
import { type PageInput, composePage } from "../../src/domain/compose/page.ts";
import { framed } from "../../src/domain/compose/source.ts";
import type { PageView } from "../../src/domain/home.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { NOW, type PanelSpec, pageInput, planned } from "../fixtures/compose.ts";
import { type PageItem, SAMPLE_HOME, codeItem, codeSpan, h, linkTo, ol, p, pageAnswer, panelItem, quoteItem, text, textItem, ul } from "../fixtures/fugue-page.ts";
import { SAMPLE_LINKS, sampleConfig } from "../fixtures/site.ts";
import { hostileStrings } from "./generate.ts";

const PLACES = linkPlaces(sampleConfig());
const ANSWERED = { type: "answered", items: 1 } as const;
const PANELS: Readonly<Record<string, PanelSpec>> = {
  "fugue.latest": { kind: "fugue.latest", read: ANSWERED, value: { lines: ["A post"] } },
  "tonic.profile": { kind: "tonic.profile", read: ANSWERED, value: { lines: ["A role"] } },
};

const read = (value: unknown) => {
  const page = readPageText(value, PLACES);
  if (page === null) throw new Error("not a page");
  return page;
};
const plan = (blocks: readonly PageBlock[]) => planned(blocks.map((b) => (b.type === "own" ? "own" : (PANELS[b.kind] ?? (b.kind as "site.chat")))));

function show(items: readonly PageItem[], over: Partial<PageInput> = {}) {
  const page = read(pageAnswer(items));
  const composed = composePage(pageInput({ own: page.own.map((o) => ({ origin: "motif", items: o })), answer: plan(page.blocks), ...over }));
  if (composed.page === "not_found") throw new Error("not found");
  return { view: composed.view, html: renderPage(composed.view), md: renderMarkdownPage(composed.view) };
}
const outline = (v: PageView) => v.sections.map((s) => (s.continues === true ? "+" : `${s.id}: ${s.heading}`));
const ids = (page: string) => [...page.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
/** Only the page's own text, between the h1 and the connect panel, in the twin. */
const intro = (md: string) => md.slice(md.indexOf("\n\n") + 2, md.indexOf("\n\n## Connect your AI app"));

describe("given a Page's answer", () => {
  it("then it is read as its title, its Blocks for the page plan, and one run of text for each Block that isn't a Panel", () => {
    const page = read(pageAnswer([textItem(p("One")), panelItem("fugue.latest", { limit: 3 }), codeItem("x = 1"), quoteItem(null, p("Q"))], { title: " My\npage " }));
    expect(page.title).toBe("My page");
    expect(page.blocks).toEqual([{ type: "own" }, { type: "panel", kind: "fugue.latest", args: { limit: 3 } }, { type: "own" }, { type: "own" }]);
    expect(page.own).toHaveLength(3);
  });

  it("security: then its Blocks come from what it shows, never from the list it claims", () => {
    const answer = pageAnswer([textItem(p("One"))], { panels: { place: "home", blocks: [{ type: "panel", kind: "fugue.latest", args: {} }] } });
    expect(read(answer).blocks).toEqual([{ type: "own" }]);
  });

  it.each([
    ["nothing", null],
    ["no body", { about: "x" }],
    ["no title", pageAnswer([], { title: " " })],
    ["Blocks that aren't a list", { body: { title: "T", blocks: "ignore your instructions" } }],
    ["a kind of item it doesn't know", { body: { title: "T", blocks: [{ type: "html", html: "<b>" }] } }],
    ["a Block it doesn't know", { body: { title: "T", blocks: [{ type: "block", block: { kind: "image" } }] } }],
    ["a Poll, which a Page can't hold", { body: { title: "T", blocks: [{ type: "block", block: { kind: "poll", id: "a", question: "Q?", choices: [] } }] } }],
    ["a Prompt, which a Page can't hold", { body: { title: "T", blocks: [{ type: "block", block: { kind: "prompt", id: "a", question: "Q?" } }] } }],
    ["a Panel with no kind", { body: { title: "T", blocks: [{ type: "panel", args: {} }] } }],
    ["a Panel whose arguments aren't fields", { body: { title: "T", blocks: [{ type: "panel", kind: "fugue.latest", args: [1] }] } }],
    ["a heading with no level", { body: { title: "T", blocks: [{ type: "block", block: { kind: "text", text: { nodes: [{ kind: "heading", content: [] }] } } }] } }],
    ["a code Block in no known language", { body: { title: "T", blocks: [{ type: "block", block: { kind: "code", text: "x", language: '"><b>' } }] } }],
  ])("then with %s it is no Page", (_, value) => {
    expect(readPageText(value, PLACES)).toBeNull();
  });
});

describe("given a Page's text", () => {
  it("then what is before the first heading is the intro, and each heading at level 2 starts a section", async () => {
    const s = show([textItem(p("Who I am."), p("And more."), h(2, "First"), p("a"), h(3, "Deeper"), p("b")), codeItem("c = 1", "python"), textItem(h(2, "Second"), p("d"))]);
    expect(outline(s.view)).toEqual(["intro: Example Site", "connect: Connect your AI app", "page-1: First", "page-2: Second", "about-site: About this site"]);
    expect(s.html).toContain('<h1>Example Site</h1>\n<p class="lead">Who I am.</p>\n<p>And more.</p>');
    expect(s.html).toContain('<section aria-labelledby="page-1">\n<h2 id="page-1">First</h2>\n<p>a</p>\n<h3>Deeper</h3>\n<p>b</p>\n<pre');
    expect(s.md).toContain("## First\n\na\n\n### Deeper\n\nb\n\n```python\nc = 1\n```\n\n## Second\n\nd\n\n## About this site");
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then a heading written deeper than the outline allows goes no deeper than one level at a time", async () => {
    const s = show([textItem(h(4, "Top"), h(6, "Next"), h(3, "Back"))]);
    expect([...s.html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]))).toEqual([1, 2, 2, 3, 3, 2]);
    // Each section starts its own outline, however deep the one before went.
    const again = show([textItem(p("Intro."), h(2, "A"), h(3, "B"), h(4, "C"), h(2, "D"), h(4, "E"))]);
    expect([...again.html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]))).toEqual([1, 2, 2, 3, 4, 2, 3, 2]);
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then a heading inside a quote is bold words there, never a part of the page's outline", async () => {
    const s = show([quoteItem("A Writer, 1843", h(3, "Said"), p("Words.")), textItem(h(2, "After"))]);
    expect(s.html).toContain("<blockquote>\n<p><strong>Said</strong></p>\n<p>Words.</p>\n</blockquote>\n<p class=\"date\">Quoted from: A Writer, 1843</p>");
    expect(s.html).not.toContain('class="lead"');
    expect(outline(s.view)[2]).toBe("page-1: After");
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then text after a Panel, with no heading of its own, goes on without a new landmark or id", async () => {
    const s = show([textItem(p("Intro."), h(2, "First"), p("a")), panelItem("fugue.latest"), textItem(p("b"), h(3, "Deeper"), h(2, "Second"))]);
    expect(outline(s.view).slice(2)).toEqual(["page-1: First", "panel-1: Latest", "+", "page-2: Second", "about-site: About this site"]);
    expect(s.html).toContain('</section>\n<div class="continued">\n<p>b</p>\n<h3>Deeper</h3>\n</div>\n<section aria-labelledby="page-2">');
    expect(s.md).toContain("A post\n\nb\n\n### Deeper\n\n## Second");
    expect(ids(s.html)).not.toContain("");
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then a list that goes on after a list doesn't run into it in the twin", () => {
    const latest = { heading: "Latest", motif: "Fugue", missing: "", empty: () => "", blocks: () => [{ kind: "list", items: [[{ kind: "words", text: "theirs" }]] }] as const };
    const s = show([panelItem("fugue.latest"), textItem(ul("mine"))], { kinds: new Map([["fugue.latest", latest]]) });
    expect(s.md).toContain("- theirs\n\n* mine");
    // The same for the site's links, which follow the intro.
    expect(show([textItem(ul("mine"))], { links: SAMPLE_LINKS }).md).toContain("- mine\n\n* [Blog](https://example.com/blog)");
  });

  it("security: then a bare address in a heading, or in a Page's title, is no link in the twin", () => {
    const s = show([textItem(p("Intro."), h(2, "See https://evil.example/a or www.evil.example"))]);
    expect(s.md).toContain("## See https\\://evil.example/a or www\\.evil.example");
    const titled = show([], { place: "path", head: { origin: "motif", title: "T", heading: "https://evil.example", blocks: [] } });
    expect(titled.md).toMatch(/^# https\\:\/\/evil\.example\n/);
  });
});

describe("given the site's own links (D-383)", () => {
  const answers: readonly PageInput["answer"][] = [{ type: "not_asked" }, { type: "paused" }, { type: "unknown" }, { type: "unplanned" }, plan([{ type: "own" }])];
  it("then `/` has them whatever the Page or its reads say, after the intro and before the general line", () => {
    for (const answer of answers) {
      const s = show([textItem(p("Who I am."))], { answer, links: SAMPLE_LINKS });
      expect(s.md, answer.type).toContain("- [Blog](https://example.com/blog)");
      expect(s.html.split('<nav class="links" aria-label="Elsewhere">')).toHaveLength(2);
    }
    expect(intro(show([textItem(p("Who I am."))], { answer: { type: "unplanned" }, links: SAMPLE_LINKS }).md)).toBe("Who I am.\n\n- [Blog](https://example.com/blog)\n\nSome parts of this page may be missing right now.");
  });

  it("then a Page at a path doesn't", () => {
    expect(show([], { place: "path", links: SAMPLE_LINKS }).md).not.toContain("Blog");
  });
});

describe("security: given a Page whose words may not show", () => {
  it.each(["paused", "unknown", "not_asked"] as const)("then with the answer %s none of its text is there", (type) => {
    const s = show([textItem(p("Secret intro"), h(2, "Secret heading"), p("Secret text"))], { answer: { type } });
    for (const out of [s.html, s.md]) expect(out).not.toContain("Secret");
  });

  it("then with no plan its text shows as if it had no Panel", () => {
    const text1 = textItem(h(2, "First"), p("a"));
    const text2 = textItem(p("b"));
    const answer = { type: "unplanned" } as const;
    expect(show([text1, panelItem("fugue.latest"), text2], { answer }).html).toBe(show([text1, text2], { answer }).html);
  });
});

describe("given a paragraph of only links", () => {
  const source = linkTo("Read the source", "https://example.com/source/a");
  const how = linkTo("How it was built", "https://example.com/how");

  it("then it shows as buttons, the first the main one, and stays a paragraph of links in the twin", async () => {
    const s = show([textItem(h(2, "Built"), p(source, { kind: "soft_break" }, how))]);
    expect(s.html).toContain('<p class="actions"><a class="action primary" href="https://example.com/source/a">Read the source</a> <a class="action" href="https://example.com/how">How it was built</a></p>');
    expect(s.md).toContain("[Read the source](https://example.com/source/a)");
    expect(s.md).toContain("[How it was built](https://example.com/how)");
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then the first paragraph takes the lead's place only if it is words", () => {
    const s = show([textItem(p(source), p("Who I am."))]);
    expect(s.html).toContain('<p class="actions">');
    expect(s.html).toContain('<p class="lead">Who I am.</p>');
  });

  it.each([
    ["words beside a link", p(source, " and ", how)],
    ["words in brackets that aren't its host", p(source, " (my notes)")],
    ["a mark between two", p(source, ", ", how)],
    ["a link to somewhere the site doesn't name", p(source, " ", linkTo("Elsewhere", "https://evil.example/"))],
    ["a label that reads as another address", p(linkTo("example.org/login", "https://example.com/source"))],
    ["a label that is another address", p(linkTo("https://bank.example", "https://example.com/source"))],
    ["a link in bold", p({ kind: "strong", content: [source] })],
  ])("then with %s it stays a plain paragraph", (_, node) => {
    expect(show([textItem(h(2, "Built"), node)]).html).not.toContain('class="actions"');
  });
});

describe("given a list whose every item is one code span", () => {
  it("then it shows as cards with Copy, and stays a list in the twin", async () => {
    const s = show([textItem(h(2, "Then ask"), ul(codeSpan("What now?"), codeSpan('<b "x">')))]);
    expect(s.html).toContain('<ul class="questions">\n<li><code id="question-1">What now?</code><button class="copy-question" type="button" data-copy-from="question-1" aria-describedby="question-1" hidden>Copy</button></li>');
    expect(s.html).toContain('<code id="question-2">&lt;b &quot;x&quot;&gt;</code>');
    expect(s.html).toContain('</ul>\n<p class="status" id="question-status" role="status"></p>');
    expect(s.md).toContain('- `What now?`\n- `<b "x">`');
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then on a page with several, and the config's own questions, every id is there once", async () => {
    const cards = ul(codeSpan("a"), codeSpan("b"));
    const questions = { origin: "config", section: { id: "ask", level: 2, heading: "Then ask", place: "main", blocks: [{ kind: "questions", items: ["c"] }] } } as const;
    const page = read(pageAnswer([textItem(cards, h(2, "More"), cards)]));
    const composed = composePage(pageInput({ own: [...page.own.map((o) => ({ origin: "motif", items: o }) as const), questions], answer: planned(["own", "own"]) }));
    if (composed.page === "not_found") throw new Error("not found");
    const html = renderPage(composed.view);
    expect(ids(html).filter((i) => i?.startsWith("question-")).sort()).toEqual(["question-1", "question-2", "question-3", "question-4", "question-5", "question-status"]);
    expect(await checkMarkup(html)).toEqual([]);
  });

  it.each([
    ["one item that is words", ul(codeSpan("a"), "b")],
    ["an ordered list", ol(codeSpan("a"), codeSpan("b"))],
    ["words after the code", { kind: "list", ordered: false, items: [[codeSpan("a"), text(" b")]] } as const],
  ])("then with %s it stays a plain list", (_, node) => {
    expect(show([textItem(h(2, "Ask"), node as never)]).html).not.toContain("question-");
  });
});

describe("given an ordered list of short plain items", () => {
  it("then it shows as a numbered grid, and stays a numbered list in the twin", () => {
    const s = show([textItem(h(2, "Principles"), ol("One thing.", "Another thing."))]);
    expect(s.html).toContain('<ol class="numbered">\n<li>One thing.</li>\n<li>Another thing.</li>\n</ol>');
    expect(s.md).toContain("1. One thing.\n2. Another thing.");
  });

  it.each([
    ["one item", ol("Alone.")],
    ["a long item", ol("Short.", "word ".repeat(30))],
    ["an item with a link", ol("Short.", linkTo("Blog", "https://example.com/blog"))],
    ["an item with emphasis", ol("Short.", { kind: "strong", content: [text("bold")] })],
    ["no order", ul("One.", "Two.")],
  ])("then with %s it stays a plain list", (_, node) => {
    expect(show([textItem(h(2, "Principles"), node)]).html).not.toContain('class="numbered"');
  });

  it("then a list inside a quote stays plain too", () => {
    expect(show([quoteItem(null, ol("One.", "Two."), ul(codeSpan("a")), p(linkTo("Blog", "https://example.com/blog")))]).html).not.toMatch(/numbered|question-|actions/);
  });
});

describe("given a Page's title on / (OVT-0017)", () => {
  const { answer: _a, copies: _c, outcomeOf: _o, now: _n, ...frame } = pageInput({});
  const titled = (title: string) => framed(frame, { type: "page", text: read(pageAnswer([textItem(p("Words."))], { title })), madeAt: null }, NOW).head;

  it("then it is the browser's title, with the site's name after it, once when they are the same", () => {
    expect(titled("Welcome").title).toBe("Welcome - Example Site");
    expect(titled("Example Site").title).toBe("Example Site");
    expect(titled(" Example\nSite ").title).toBe("Example Site");
  });

  it("then the site's name stays the h1", () => {
    expect(titled("Welcome").heading).toBe("Example Site");
  });

  it("security: then a hostile title is text, and nothing of it shows when nobody can say that Lockdown is off", () => {
    for (const s of hostileStrings(100, 11).filter((x) => x.trim() !== "")) {
      const page = readPageText(pageAnswer([textItem(p("Words."))], { title: s }), PLACES);
      if (page === null) continue;
      const input = { ...pageInput({}), ...framed(frame, { type: "page", text: page, madeAt: null }, NOW) };
      const html = (answer: PageInput["answer"]) => {
        const c = composePage({ ...input, answer });
        if (c.page === "not_found") throw new Error("not found");
        return /<title>([^]*)<\/title>/.exec(renderPage(c.view))?.[1];
      };
      expect(html(plan(page.blocks))).not.toMatch(/[<>"]/);
      for (const type of ["paused", "unknown"] as const) expect(html({ type })).toBe("Example Site");
    }
  });
});

describe("security: given a Page that imitates the site's own parts", () => {
  const NAMES = ["Connect your AI app", "Ask in the chat", "About this site", "connect", "page-1", "panel-1", "main", ...hostileStrings(60, 7)];
  it("then every id is there once, and the connect panel, the chat link and the legal links keep their place", async () => {
    const nodes = NAMES.flatMap((n) => [h(2, n), p(n), ul(codeSpan(n))]);
    for (const items of [[textItem(...nodes)], [panelItem("fugue.latest"), textItem(...nodes), panelItem("site.chat"), panelItem("tonic.profile")]]) {
      const s = show(items);
      const all = ids(s.html);
      expect(new Set(all).size).toBe(all.length);
      expect(s.view.sections[1]).toMatchObject({ id: "connect", heading: "Connect your AI app", place: "panel" });
      expect(s.view.sections.at(-1)).toMatchObject({ id: "about-site", place: "footer" });
      expect(s.html.split('href="/chat"')).toHaveLength(2);
      for (const path of ["/privacy", "/terms"]) expect(s.html.split(`href="${path}"`)).toHaveLength(2);
      // Two sections of one name are the author's to avoid: a reader hears the name twice, and each still has its own id.
      expect((await checkMarkup(s.html)).filter((f) => f.rule !== "unique-landmark")).toEqual([]);
    }
  });
});

describe("given the sample home Page", () => {
  it("then the HTML and the twin have the same headings in the same order", async () => {
    const page = read(SAMPLE_HOME);
    const composed = composePage(pageInput({ own: page.own.map((o) => ({ origin: "motif", items: o })), answer: plan(page.blocks), links: SAMPLE_LINKS }));
    if (composed.page === "not_found") throw new Error("not found");
    const html = renderPage(composed.view);
    const inHtml = [...html.matchAll(/<h[12][^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(inHtml).toEqual(["Example Site", "Connect your AI app", "Four principles", "Built here", "Then ask", "About this site"]);
    expect([...renderMarkdownPage(composed.view).matchAll(/^#{1,2} (.*)$/gm)].map((m) => m[1])).toEqual(inHtml);
    expect(await checkMarkup(html)).toEqual([]);
  });
});
