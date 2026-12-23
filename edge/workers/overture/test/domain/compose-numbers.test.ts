// The site's own numbers (OVT-0011, D-402): SITE_NUMBERS as the deploy will
// fill it, and where `site.numbers` puts it on a page.
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { parseNumbers } from "../../src/domain/compose/numbers.ts";
import { type PageInput, composePage } from "../../src/domain/compose/page.ts";
import { readPageText } from "../../src/domain/compose/own.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { pageInput, planned } from "../fixtures/compose.ts";
import { type PageItem, h, p, pageAnswer, panelItem, textItem, ul } from "../fixtures/fugue-page.ts";

const COUNTS = { "pull-requests": 12, "rust-tests": 1_234, decisions: 56 };
const parsed = parseNumbers(JSON.stringify(COUNTS));
const NUMBERS = parsed.kind === "ok" ? parsed.numbers : [];
const FACTS = panelItem("site.numbers");

function show(items: readonly PageItem[], over: Partial<PageInput> = {}) {
  const page = readPageText(pageAnswer(items), []);
  if (page === null) throw new Error("not a page");
  const answer = planned(page.blocks.map((b) => (b.type === "own" ? "own" : (b.kind as "site.chat"))));
  const composed = composePage(pageInput({ own: page.own.map((o) => ({ origin: "motif", items: o })), answer, numbers: NUMBERS, ...over }));
  if (composed.page === "not_found") throw new Error("not found");
  return { view: composed.view, html: renderPage(composed.view), md: renderMarkdownPage(composed.view) };
}

describe("given SITE_NUMBERS", () => {
  it("then each count is its number, in groups of three, and what it counts", () => {
    expect(parsed).toEqual({
      kind: "ok",
      numbers: [
        { value: "12", label: "pull requests merged, each planned and reviewed" },
        { value: "1,234", label: "Rust tests on the rules" },
        { value: "56", label: "decisions, each with its reason" },
      ],
    });
  });

  it("then left out or empty, there are none", () => {
    for (const raw of [undefined, ""]) expect(parseNumbers(raw)).toEqual({ kind: "none" });
  });

  it.each([
    ["not JSON", "12"],
    ["not JSON", "{"],
    ["a value that isn't text", COUNTS],
    ["a list", "[1,2,3]"],
    ["null", "null"],
    ["a count missing", JSON.stringify({ "pull-requests": 1, decisions: 1 })],
    ["one more", JSON.stringify({ ...COUNTS, stars: 5 })],
    ["another name", JSON.stringify({ "pull-requests": 1, "rust-tests": 1, stars: 1 })],
    ["zero", JSON.stringify({ ...COUNTS, decisions: 0 })],
    ["a part", JSON.stringify({ ...COUNTS, decisions: 1.5 })],
    ["text for a number", JSON.stringify({ ...COUNTS, decisions: "<b>1</b>" })],
  ])("then with %s it is malformed", (_, raw) => {
    expect(parseNumbers(raw)).toEqual({ kind: "malformed" });
  });
});

describe("given a Page with site.numbers", () => {
  it("then the numbers join the section before them, which gets the frame, and what follows stays in it", async () => {
    const s = show([textItem(h(2, "Built here"), p("Words.")), FACTS, textItem(p("More."), h(2, "Next"))]);
    expect(s.view.sections.map((x) => `${x.id} ${x.place}`)).toEqual(["intro main", "connect panel", "page-1 showcase", "page-2 main", "about-site footer"]);
    expect(s.html).toContain('<section class="showcase" aria-labelledby="page-1">\n<h2 id="page-1">Built here</h2>\n<p>Words.</p>\n<ul class="facts">\n<li><span class="fact-value">12</span>');
    expect(s.html).toContain("</ul>\n<p>More.</p>\n</section>");
    expect(s.md).toContain("Words.\n\n- **12** pull requests merged, each planned and reviewed\n- **1,234** Rust tests on the rules\n- **56** decisions, each with its reason\n\nMore.");
    expect(await checkMarkup(s.html)).toEqual([]);
  });

  it("then placed twice, they show once", () => {
    expect(show([textItem(h(2, "A")), FACTS, textItem(h(2, "B")), FACTS]).html.split('class="facts"')).toHaveLength(2);
  });

  it("then before any section they are in the intro, and after another part of the site they stand by themselves, with no frame", async () => {
    const first = show([textItem(p("Who I am.")), FACTS]);
    expect(first.view.sections[0]?.blocks.map((b) => b.kind)).toEqual(["paragraph", "facts"]);
    const after = show([textItem(h(2, "A")), panelItem("site.chat"), FACTS]);
    expect(after.view.sections[4]).toMatchObject({ continues: true, place: "main" });
    for (const s of [first, after]) {
      expect(s.html).not.toContain('class="showcase"');
      expect(await checkMarkup(s.html)).toEqual([]);
    }
  });

  it("then beside a list, the twin keeps the two apart", () => {
    const s = show([textItem(h(2, "A"), ul("before")), FACTS, textItem(ul("after"))]);
    expect(s.md).toContain("- before\n\n* **12**");
    expect(s.md).toContain("reason\n\n- after");
  });

  it("then with no numbers it is the same bytes as a Page without it", () => {
    const around = [textItem(h(2, "A"), p("a")), textItem(p("b"))] as const;
    const without = show([...around]);
    for (const numbers of [[], NUMBERS]) expect(show([around[0], FACTS, around[1]], { numbers }).html === without.html).toBe(numbers.length === 0);
  });

  it("then with no plan they don't show, as no Panel does", () => {
    expect(show([textItem(h(2, "A")), FACTS], { answer: { type: "unplanned" } }).html).not.toContain('class="facts"');
  });
});
