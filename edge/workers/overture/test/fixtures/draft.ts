// Synthetic drafts as Cadence's readDraft answers them (FUG-0019): one of
// every Block kind Fugue has, with words that occur nowhere else, so a test
// can look for each on the page.
const text = (t: string) => ({ kind: "text", text: t });
const link = (label: string, url: string) => ({ kind: "link", content: [text(label)], url });
const nodes = (n: string) => ({
  nodes: [
    { kind: "heading", level: 2, content: [text(`${n} heading`), link(`${n} heading link`, `https://${n}-heading.example.net/`)] },
    { kind: "heading", level: 4, content: [text(`${n} deep heading`)] },
    {
      kind: "paragraph",
      content: [
        text(`${n} plain`),
        { kind: "soft_break" },
        { kind: "emphasis", content: [text(`${n} emphasis`), { kind: "strong", content: [link(`${n} nested link`, `https://${n}-nested.example.net/a?b=c&d=%20#e`)] }] },
        { kind: "strong", content: [text(`${n} strong`)] },
        { kind: "code", text: `${n} code <b>` },
        // A label that names another address, and one that is its own.
        link("https://safe.example.com/", `https://${n}-elsewhere.example.net/real`),
        link(`https://${n}-own.example.net/x`, `https://${n}-own.example.net/x`),
      ],
    },
    { kind: "list", ordered: true, items: [[text(`${n} first item`)], [link(`${n} item link`, `https://${n}-item.example.net/`)]] },
    { kind: "list", ordered: false, items: [[text(`${n} bullet`)]] },
  ],
});

const DATES = { published: "2026-12-12T09:30:00Z", updated: "2026-12-13T10:45:59Z", revision: 7 };

export const POST = {
  slug: "a-post",
  title: "The title & more",
  summary: "The summary <i>.",
  tags: ["first-tag", "second-tag"],
  ...DATES,
  blocks: [
    { kind: "text", text: nodes("body") },
    { kind: "code", language: "rust", text: "fn first() {}\n\tlet second = \"line\";" },
    { kind: "code", text: "no language here" },
    { kind: "quote", text: nodes("quoted"), attribution: "The quote's source" },
    { kind: "prompt", id: "ask-id", question: "The prompt's question?" },
    { kind: "poll", id: "poll-id", question: "The poll's question?", choices: [{ id: "choice-a", label: "Choice one" }, { id: "choice-b", label: "Choice two" }] },
  ],
};

export const PAGE = {
  slug: "a-page",
  title: "The page's title",
  ...DATES,
  blocks: [
    { type: "block", block: { kind: "text", text: nodes("page") } },
    { type: "panel", kind: "fugue.latest", args: {} },
    { type: "panel", kind: "fugue.read", args: { slug: "shown-post" } },
    { type: "panel", kind: "new.kind", args: { count: 3 } },
  ],
};

export const shown = (kind: "post" | "page", document: unknown, over: Record<string, unknown> = {}) => ({ lockdown: "off", draft: "shown", kind, slug: kind === "post" ? "a-post" : "a-page", code: "4821", change: "new", document, ...over });
