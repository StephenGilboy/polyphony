// The draft's page (FUG-0019, D-463): what it shows for each answer, and that
// it leaves out nothing that publishing would make public.
import { describe, expect, it } from "vitest";
import pageSchema from "../../../../../crates/fugue-core/schema/site_page.schema.json" with { type: "json" };
import postSchema from "../../../../../crates/fugue-core/schema/post.schema.json" with { type: "json" };
import { checkDraftAnswer, draftLinksOpen } from "../../src/domain/draft-answer.ts";
import { draftPage } from "../../src/domain/draft-page.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { PAGE, POST, shown } from "../fixtures/draft.ts";
import { FAKE_ASSETS } from "../fixtures/site.ts";

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const pageOf = (answer: unknown) => {
  const made = draftPage(checkDraftAnswer(answer instanceof Uint8Array ? answer : bytes(answer)), { origin: "https://site.example", siteName: "Example Site", assets: FAKE_ASSETS });
  const html = renderPage(made.view);
  // What a reader reads: the markup gone, entities back.
  const read = (/<main[^>]*>([^]*)<\/main>/.exec(html)?.[1] ?? "").replace(/<[^>]*>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return { ...made, html, read, flat: read.replace(/\s+/g, " ").trim() };
};

/** Every text in a document that its writer can choose. Only the names of kinds are left out: Fugue has a fixed list of them. */
function texts(v: unknown, under = ""): string[] {
  if (typeof v === "string") return ["kind", "type"].includes(under) ? [] : [v];
  if (Array.isArray(v)) return v.flatMap((x) => texts(x, under));
  return typeof v === "object" && v !== null ? Object.entries(v).flatMap(([k, x]) => texts(x, k)) : [];
}

type Variant = { readonly properties: Readonly<Record<string, unknown>> };
/** The kinds a schema's union lists, each with its members. */
const kinds = (union: { readonly oneOf: readonly unknown[] }, tag: string) => (union.oneOf as Variant[]).map((o) => [(o.properties[tag] as { const: string }).const, Object.keys(o.properties).sort()] as const);
/** Every member the objects of one kind have in `v`. */
function membersIn(v: unknown, tag: string, name: string): Set<string> {
  if (Array.isArray(v)) return new Set(v.flatMap((x) => [...membersIn(x, tag, name)]));
  if (typeof v !== "object" || v === null) return new Set();
  const own = (v as Record<string, unknown>)[tag] === name ? Object.keys(v) : [];
  return new Set([...own, ...Object.values(v).flatMap((x) => [...membersIn(x, tag, name)])]);
}

describe("security: a draft's page shows all that publishing would make public", () => {
  it.each([["post", POST], ["page", PAGE]] as const)("given a %s with every kind of Block, then each of its texts can be read, addresses and Panels' arguments included", (kind, document) => {
    const { status, read, flat } = pageOf(shown(kind, document));
    expect(status).toBe(200);
    const all = texts(document);
    expect(all.length).toBeGreaterThan(20);
    for (const t of all) {
      const time = /^\d{4}-\d{2}-\d{2}T/.test(t) ? t.replace("T", " ").replace("Z", " UTC") : t;
      expect(t.includes("\n") ? read : flat, t).toContain(time);
    }
    expect(flat).toContain("Revision: 7");
  });

  it("given Fugue's own schemas, then the samples above hold every Block, text and Panel kind, each with every member", () => {
    const { Block, Node, Inline } = postSchema.$defs;
    for (const union of [Block, Node, Inline]) for (const [name, members] of kinds(union, "kind")) for (const m of members) expect([...membersIn(POST, "kind", name)], name).toContain(m);
    for (const [name, members] of kinds(pageSchema.$defs.PageItem, "type")) expect([...membersIn(PAGE, "type", name)].sort(), name).toEqual(members);
    expect(Object.keys(POST).sort()).toEqual(Object.keys(postSchema.properties).sort());
    expect(Object.keys(PAGE).sort()).toEqual(Object.keys(pageSchema.properties).sort());
  });

  it("given a link whose words name another address, then the real one stands beside them, and no link in the draft is live", () => {
    const { flat, html } = pageOf(shown("post", POST));
    expect(flat).toContain("https://safe.example.com/ (https://body-elsewhere.example.net/real)");
    expect(flat).not.toContain("(https://body-own.example.net/x)");
    expect([...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1])).toEqual(["#main", "/privacy", "/terms"]);
  });

  it("given a quote with nothing in it to read, then the page says so and shows its source", () => {
    // Fugue takes such a quote, and publishing it makes the source public.
    const space = { nodes: [{ kind: "paragraph", content: [{ kind: "code", text: " " }] }] };
    const { status, flat } = pageOf(shown("post", { ...POST, blocks: [{ kind: "quote", text: space, attribution: "Words in the source" }, { kind: "text", text: space }] }));
    expect(status).toBe(200);
    expect(flat).toContain("A quote with nothing in it to read. Quoted from: Words in the source A text with nothing in it to read.");
    const page = pageOf(shown("page", { ...PAGE, blocks: [{ type: "block", block: { kind: "quote", text: { nodes: [] }, attribution: "Words in the source" } }] }));
    expect(page.flat).toContain("Quoted from: Words in the source");
  });

  it("given a Prompt or a Poll, then each id stands beside its question or choice", () => {
    expect(pageOf(shown("post", POST)).flat).toContain("A question for readers: The prompt's question? (id: ask-id) A poll: The poll's question? (id: poll-id) Choice one (id: choice-a) Choice two (id: choice-b)");
    for (const id of [undefined, 7, ""]) for (const b of [{ kind: "prompt", id, question: "Why?" }, { kind: "poll", id: "a", question: "Why?", choices: [{ id, label: "A" }] }]) expect(pageOf(shown("post", { ...POST, blocks: [b] })).status).toBe(503);
  });

  it("given an address with a character that can't be seen, then it shows, percent-encoded", () => {
    const hidden = { ...POST, blocks: [{ kind: "text", text: { nodes: [{ kind: "paragraph", content: [{ kind: "link", content: [{ kind: "text", text: "Here" }], url: "https://a.example/\u200bb" }] }] } }] };
    expect(pageOf(shown("post", hidden)).flat).toContain("Here (https://a.example/%E2%80%8Bb)");
  });

  it.each<[string, unknown]>([
    ["a member this page doesn't know", { ...POST, hidden: "Unseen words" }],
    ["a Block's member it doesn't know", { ...POST, blocks: [{ kind: "prompt", id: "a", question: "Why?", hint: "Unseen words" }] }],
    ["a Poll's choice with a member it doesn't know", { ...POST, blocks: [{ kind: "poll", id: "a", question: "Why?", choices: [{ id: "a", label: "A", hint: "Unseen words" }, { id: "b", label: "B" }] }] }],
    ...([
      ["a Text's tree", { nodes: [], note: "Unseen words" }],
      ["a paragraph", { nodes: [{ kind: "paragraph", content: [{ kind: "text", text: "a" }], note: "Unseen words" }] }],
      ["a link", { nodes: [{ kind: "paragraph", content: [{ kind: "link", content: [{ kind: "text", text: "a" }], url: "https://a.example/", title: "Unseen words" }] }] }],
      ["words inside a list's emphasis", { nodes: [{ kind: "list", ordered: false, items: [[{ kind: "emphasis", content: [{ kind: "text", text: "a", note: "Unseen words" }] }]] }] }],
    ] as const).flatMap(([where, text]) => ["text", "quote"].map((kind): [string, unknown] => [`${where} in a ${kind}, with a member it doesn't know`, { ...POST, blocks: [{ kind, text }] }])),
    ["a Block kind it doesn't know", { ...POST, blocks: [{ kind: "video", text: "Unseen words" }] }],
    ["a Page's member in a Post", { ...POST, blocks: [{ type: "panel", kind: "fugue.latest", args: {} }] }],
    ["another slug than the answer names", { ...POST, slug: "b-post" }],
    ["a missing member", { ...POST, summary: undefined }],
    ["no document", null],
  ])("given %s, then nothing of the draft shows, and the page is unavailable", (_what, document) => {
    const { status, html, reason } = pageOf(shown("post", document));
    expect([status, reason]).toEqual([503, "bad_document"]);
    for (const t of ["Unseen", "The title", "4821", "a-post"]) expect(html).not.toContain(t);
  });

  it("given a Panel with a member this page doesn't know, then the page is unavailable", () => {
    expect(pageOf(shown("page", { ...PAGE, blocks: [{ type: "panel", kind: "fugue.latest", args: {}, note: "Unseen" }] })).status).toBe(503);
  });
});

describe("security: a draft's page and its surroundings", () => {
  it("then it has no script, form, button or frame, and its title and address tell nothing of the draft", () => {
    for (const answer of [shown("post", POST), shown("page", PAGE), { lockdown: "off", draft: "changed" }, { lockdown: "on" }]) {
      const { html } = pageOf(answer);
      expect(html).not.toMatch(/<(?:script|form|button|iframe|img|base|meta http-equiv)\b/i);
      expect(html).toContain("<title>Draft</title>");
    }
  });

  it("given markup in the draft's words, then it stays words", () => {
    const { html } = pageOf(shown("post", { ...POST, title: "<script>x</script>" }));
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
  });
});

describe("given an answer from Cadence", () => {
  it("when it holds a draft, then the page says first that it is a draft, not published, with its code, and last to go back to the chat", () => {
    const { flat } = pageOf(shown("post", POST));
    expect(flat).toMatch(/^Draft\. Not published\. Draft code: 4821 Before it is published, the question in your chat must show this same code\. The title & more Nothing is published at this address yet\. Post: a-post /);
    expect(flat).toMatch(/To publish it, go back to your chat This page can't publish or change anything\.$/);
    expect(pageOf(shown("page", PAGE)).flat).toContain("Shows here: latest posts and notes (fugue.latest) Shows here: a post (fugue.read), with slug: shown-post Shows here: new.kind, with count: 3");
  });

  it.each([["new", "Nothing is published at this address yet."], ["revision", "It replaces what is published at this address."], ["same", "It is the same as what is published at this address."], [null, "can't say whether the draft is new"]])("when publishing would be %j, then the page says so", (change, words) => {
    expect(pageOf(shown("post", POST, { change })).flat).toContain(words);
  });

  it.each([
    [{ lockdown: "off", draft: "changed" }, 410, "This draft has changed", "Ask for a new link in your chat."],
    [{ lockdown: "off", draft: "not_found" }, 404, "This link doesn't work", "Ask for a new link in your chat."],
    [{ lockdown: "on" }, 503, "No draft can be shown right now", "Paused by the owner."],
    [{ lockdown: "off", problem: "unavailable" }, 503, "The draft can't be shown right now", "Try again in a minute."],
    [{ problem: "bad_request" }, 503, "The draft can't be shown right now", "Try again in a minute."],
    [{ lockdown: "unknown" }, 503, "The draft can't be shown right now", "Try again in a minute."],
  ])("when it is %j, then the status is %i and the page says what to do", (answer, status, heading, does) => {
    const page = pageOf(answer);
    expect(page.status).toBe(status);
    expect(page.flat).toContain(heading);
    expect(page.flat).toContain(does);
  });

  it.each([
    ["Lockdown on", { ...shown("post", POST), lockdown: "on" }],
    ["Lockdown unknown", { ...shown("post", POST), lockdown: "unknown" }],
    ["no word on Lockdown", { ...shown("post", POST), lockdown: undefined }],
    ["a problem", { ...shown("post", POST), problem: "unavailable" }],
    ["a code of five digits", shown("post", POST, { code: "48211" })],
    ["another kind", shown("post", POST, { kind: "note" })],
    ["a change it doesn't know", shown("post", POST, { change: "Unseen" })],
    ["bytes that are no JSON", new TextEncoder().encode("{")],
  ])("security: when it holds a draft with %s, then none of it shows", (_what, answer) => {
    const { status, html } = pageOf(answer);
    expect(status).toBe(503);
    expect(html).not.toContain("The title");
  });
});

it("only the exact word opens draft links", () => {
  expect(draftLinksOpen("open")).toBe(true);
  for (const v of [undefined, "", "closed", "on", "Open", "open ", true, 1]) expect(draftLinksOpen(v)).toBe(false);
});
