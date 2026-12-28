// Made-up Fugue answers (OVT-0010), typed by Fugue's own generated schema
// types, so a change to its shape fails the typecheck here.
import type { Inline, LatestAnswer, LatestItem, Node } from "../../../../packages/fugue/src/generated/latest.ts";
import type { Block, PublicPost, PublicPostAnswer } from "../../../../packages/fugue/src/generated/public_post.ts";

export type { Block, LatestItem, Node };

const FRAME = { about: "Posts and notes by the owner.", licence: { name: "An Example Licence", notice: "Shared under an example licence.", requests: "Ask the owner.", url: "https://example.com/licence" }, source: "Fugue" };

export const latest = (...items: readonly LatestItem[]): LatestAnswer => ({ ...FRAME, body: { cursor: "c1", items: [...items] } });

/** The answer before anything was ever published: no items and no cursor (FUG-0011). */
export const NEVER_PUBLISHED: LatestAnswer = { ...FRAME, body: { items: [] } };

const text = (t: string): Inline => ({ kind: "text", text: t });

export const post = (over: Partial<Extract<LatestItem, { kind: "post" }>> = {}): LatestItem => ({ kind: "post", slug: "a-first-post", title: "A first post", summary: "What this place is for.", feed_at: "2026-12-12T09:30:00Z", ...over });

export const note = (...nodes: readonly Node[]): LatestItem => ({ kind: "note", id: "n1", feed_at: "2026-12-14T10:00:00Z", published: "2026-12-14T10:00:00Z", text: { nodes: [...nodes] } });

export const paragraph = (...content: readonly (Inline | string)[]): Node => ({ kind: "paragraph", content: content.map((c) => (typeof c === "string" ? text(c) : c)) });

/** Every kind of node and mark a Note can hold. */
export const RICH_NOTE = note(
  { kind: "heading", level: 2, content: [text("What changed")] },
  paragraph("Words with ", { kind: "emphasis", content: [text("some "), { kind: "strong", content: [text("weight")] }] }, ", ", { kind: "code", text: "a `tick`" }, " and ", { kind: "link", content: [text("a link")], url: "https://example.com/blog/a" }, " here,", { kind: "soft_break" }, "and ", { kind: "link", content: [text("one elsewhere")], url: "https://elsewhere.example/page" }, "."),
  { kind: "heading", level: 3, content: [text("In detail")] },
  { kind: "list", ordered: false, items: [[text("one")], [text("two")]] },
  { kind: "list", ordered: true, items: [[text("first")], [text("second")]] },
);

export const FEATURED: LatestItem = { kind: "featured", id: "r1", feed_at: "2026-12-13T08:00:00Z" };

export const SAMPLE_LATEST = latest(RICH_NOTE, FEATURED, post());

export const readPost = (blocks: readonly Block[], over: Partial<PublicPost> = {}): PublicPostAnswer => ({
  ...FRAME,
  body: {
    slug: "a-first-post",
    title: "A first post",
    summary: "What this place is for.",
    tags: [],
    published: "2026-12-12T09:30:00Z",
    updated: "2026-12-14T10:00:00Z",
    revision: 2,
    blocks: [...blocks],
    featured: [{ kind: "thought", name: "A reader", text: "A reader's thought.", words: "A reader's words, shown with their consent; they keep their rights in them" }],
    how_to_answer: "Tell your agent.",
    polls: {},
    reactions: { verified: { useful: 3 }, web: {} },
    ...over,
  },
});

/** Every kind of Block a Post can hold. */
export const SAMPLE_POST = readPost([
  { kind: "text", text: { nodes: [{ kind: "heading", level: 2, content: [text("Why")] }, paragraph("Because.")] } },
  { kind: "code", language: "rust", text: 'fn main() {\n\tprintln!("a line long enough that a phone has to scroll it sideways to read the whole of it");\n}' },
  { kind: "quote", attribution: "A Writer, 1843", text: { nodes: [paragraph("Quoted words."), paragraph("And more.")] } },
  { kind: "prompt", id: "next", question: "What should come next?" },
  { kind: "poll", id: "best", question: "Which part was best?", choices: [{ id: "a", label: "The start" }, { id: "b", label: "The end" }] },
]);

/** A Post's text as Fugue holds it, for a page of its own (FUG-0010): headings that cut it into sections, and lists and links that stay as they are. */
export const SAMPLE_ARTICLE = readPost(
  [
    { kind: "text", text: { nodes: [paragraph("Words before any heading, with ", { kind: "link", content: [text("a link elsewhere")], url: "https://elsewhere.example/page" }, ".")] } },
    { kind: "text", text: { nodes: [{ kind: "heading", level: 2, content: [text("Why")] }, paragraph("Because."), { kind: "heading", level: 3, content: [text("In detail")] }, { kind: "list", ordered: false, items: [[{ kind: "code", text: "first" }], [{ kind: "code", text: "second" }]] }] } },
    { kind: "code", language: "rust", text: 'fn main() {\n\tprintln!("a line long enough that a phone has to scroll it sideways to read the whole of it");\n}' },
    { kind: "text", text: { nodes: [{ kind: "heading", level: 2, content: [text("How")] }, paragraph({ kind: "link", content: [text("One")], url: "https://one.example/" }, " ", { kind: "link", content: [text("Two")], url: "https://two.example/" })] } },
    { kind: "quote", attribution: "A Writer, 1843", text: { nodes: [{ kind: "heading", level: 2, content: [text("Theirs")] }, paragraph("Quoted words.")] } },
    { kind: "prompt", id: "next", question: "What should come next?" },
    { kind: "poll", id: "best", question: "Which part was best?", choices: [{ id: "a", label: "The start" }, { id: "b", label: "The end" }] },
  ],
  { tags: ["notes", "making things"] },
);
