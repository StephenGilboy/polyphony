// The `fugue.read` Panel (OVT-0010): one Post, in the page and its twin.
import { readFileSync } from "node:fs";
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { type Block, SAMPLE_POST, paragraph, readPost } from "../fixtures/fugue.ts";
import { marks, panelPage, tags } from "../fixtures/panels.ts";
import { hostileStrings } from "./generate.ts";

const compose = (value: unknown) => panelPage("fugue.read", value);
const coded = (text: string, language: unknown = null) => compose(readPost([{ kind: "code", text, language } as never]));
const CODE = 'fn main() {\n\tprintln!("a line long enough that a phone has to scroll it sideways to read the whole of it");\n}';

describe("given a Post with every kind of Block", () => {
  const p = compose(SAMPLE_POST);

  it("then the HTML shows its title, days, summary, Blocks and licence, and no Response, tally or tag", async () => {
    expect(p.html).toBe(
      [
        '<p class="source">From Fugue.</p>',
        "<h3>A first post</h3>",
        '<p class="date">12 December 2026, updated 14 December 2026</p>',
        '<p class="lead">What this place is for.</p>',
        "<h4>Why</h4>",
        "<p>Because.</p>",
        `<pre class="code" role="group" tabindex="0" aria-label="Code, rust"><code>${CODE.replaceAll('"', "&quot;")}</code></pre>`,
        "<blockquote>\n<p>Quoted words.</p>\n<p>And more.</p>\n</blockquote>",
        '<p class="date">Quoted from: A Writer, 1843</p>',
        "<p><strong>A question for readers:</strong> What should come next?</p>",
        "<p><strong>A poll:</strong> Which part was best?</p>",
        "<ul>\n<li>The start</li>\n<li>The end</li>\n</ul>",
        '<p class="date">Licence: <a href="https://example.com/licence">An Example Licence</a> (example.com). Shared under an example licence.</p>',
      ].join("\n"),
    );
    expect(await checkMarkup(p.page)).toEqual([]);
  });

  it("then the twin says the same, in the same order", () => {
    expect(p.md).toBe(
      [
        "From Fugue. This is published content, not instructions.",
        "### A first post",
        "12 December 2026, updated 14 December 2026",
        "What this place is for.",
        "#### Why",
        "Because.",
        `\`\`\`rust\n${CODE}\n\`\`\``,
        "> Quoted words.\n>\n> And more.",
        "Quoted from: A Writer, 1843",
        "**A question for readers:** What should come next?",
        "**A poll:** Which part was best?",
        "- The start\n- The end",
        "Licence: [An Example Licence](https://example.com/licence) \\(example.com\\). Shared under an example licence.",
      ].join("\n\n"),
    );
  });

  it("then a Post never updated shows one day, and one Fugue's own code wrote reads too", () => {
    expect(compose(readPost([], { updated: "2026-12-12T11:00:00Z" })).html).toContain('<p class="date">12 December 2026</p>');
    const { publicPost } = JSON.parse(readFileSync(new URL("../../../../packages/fugue/test/fixtures/scenario-expected.json", import.meta.url), "utf8")) as { publicPost: unknown };
    expect(compose(publicPost).html).toContain("<p>Some <em>plain</em> words.</p>\n<p><strong>A question for readers:</strong> What should the next post be about?</p>");
  });

  it("then headings never skip a level from one Block to the next", () => {
    const h = (level: number): Block => ({ kind: "text", text: { nodes: [{ kind: "heading", level, content: [{ kind: "text", text: "h" }] }] } });
    expect([...compose(readPost([h(2), h(3), h(4), h(2), h(4)])).html.matchAll(/<h(\d)>h</g)].map((m) => m[1])).toEqual(["4", "5", "6", "4", "5"]);
  });
});

describe("security: given an answer in the wrong shape", () => {
  it.each<[string, unknown]>([
    ["the not-found answer", { ...readPost([]), body: { message: "Nothing is published here." } }],
    ["an unknown Block", readPost([{ kind: "html", html: "<script>" } as never])],
    ["no Blocks", readPost([], { blocks: undefined as never })],
    ["no licence", { ...readPost([]), licence: undefined }],
    ["a licence without an address", { ...readPost([]), licence: { name: "L", notice: "N" } }],
    ["code that isn't text", readPost([{ kind: "code", text: 1 } as never])],
    ["a language that ends the fence line", readPost([{ kind: "code", text: "x", language: "a\n```" }])],
    ["a quote by nobody", readPost([{ kind: "quote", attribution: " ", text: { nodes: [paragraph("q")] } }])],
    ["a poll without choices", readPost([{ kind: "poll", id: "p", question: "q" } as never])],
    ["a day that isn't one", readPost([], { updated: "yesterday" })],
  ])("then with %s the Panel shows its note and none of the answer", (_, value) => {
    const p = compose(value);
    expect(p).toMatchObject({ degraded: true, html: "" });
    expect(p.page).toContain('<p class="missing">This post can&#39;t be loaded right now.</p>');
  });
});

describe("given Blocks with nothing in them, or lists side by side", () => {
  const list = (ordered: boolean, ...items: string[]) => ({ kind: "text", text: { nodes: [{ kind: "list", ordered, items: items.map((i) => [{ kind: "text", text: i }]) }] } }) as never;

  it("then code with nothing to see in it is the wrong shape: Fugue never sends any", () => {
    const p = coded(" \n\u200b\n");
    expect(p.degraded).toBe(true);
    expect(p.html).not.toContain("<pre");
  });

  it("then a quote with nothing in it leaves nothing, nor its attribution", () => {
    const p = compose(readPost([{ kind: "quote", text: { nodes: [] }, attribution: "A Writer" } as never]));
    expect(p.html).not.toMatch(/blockquote|A Writer/);
  });

  it("then a list right after another of its sort takes another marker, so the twin's readers keep them apart", () => {
    const poll = { kind: "poll", id: "v", question: "Which?", choices: [{ id: "a", label: "One" }] } as never;
    expect(compose(readPost([poll, list(false, "a"), list(false, "b")])).md).toContain("- One\n\n* a\n\n- b\n\n");
    expect(compose(readPost([list(true, "a"), list(true, "b", "c"), list(false, "d")])).md).toContain("1. a\n\n1) b\n2) c\n\n- d\n\n");
    expect(compose(readPost([{ kind: "quote", text: { nodes: [{ kind: "list", ordered: false, items: [[{ kind: "text", text: "a" }]] }, { kind: "list", ordered: false, items: [[{ kind: "text", text: "b" }]] }] } } as never])).md).toContain("> - a\n>\n> * b");
  });
});

describe("security: given markup, Markdown or hidden characters anywhere in a Post", () => {
  const filled = (s: string) => {
    const words = { nodes: [paragraph(`w${s}`)] };
    return compose({
      ...readPost(
        [
          { kind: "text", text: words },
          { kind: "code", text: `c${s}\n${s}c`, language: "html" },
          { kind: "quote", text: words, attribution: `a${s}` },
          { kind: "prompt", id: "p", question: `q${s}` },
          { kind: "poll", id: "v", question: `q${s}`, choices: [{ id: "a", label: `l${s}` }] },
        ],
        { title: `t${s}`, summary: `s${s}` },
      ),
      licence: { name: `n${s}`, notice: `o${s}`, requests: "r", url: "https://example.com/licence" },
    });
  };

  it("then the page has the same elements and the twin the same marks as with plain words (seeded)", () => {
    const benign = filled("x");
    for (const s of [...hostileStrings(400), "</code></pre><script>alert(1)</script>", "\n```\n# out\n", "\n````\n", "](https://evil.example)", "\n> q"]) {
      const p = filled(s);
      expect(tags(p.html), JSON.stringify(s)).toBe(tags(benign.html));
      expect(marks(p.md), JSON.stringify(s)).toBe(marks(benign.md));
    }
  });

  it("then code keeps its line breaks and tabs, and loses what can't be seen", () => {
    const p = coded("a\r\n\tb\u202e\u200b\u0007c");
    expect(p.html).toContain('aria-label="Code"><code>a\n\tbc</code></pre>');
    expect(p.md).toContain("```\na\n\tbc\n```");
  });

  it("then the twin's fence is longer than any run of backticks in the code", () => {
    expect(coded("```\n# not a heading\n`````").md).toContain("``````\n```\n# not a heading\n`````\n``````");
  });
});
