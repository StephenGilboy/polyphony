// Made-up Fugue answers (OVT-0010), typed by Fugue's own generated schema
// types, so a change to its shape fails the typecheck here.
import type { Inline, LatestAnswer, LatestItem, Node } from "../../../../packages/fugue/src/generated/latest.ts";

export type { LatestItem, Node };

const FRAME = { about: "Posts and notes by the owner.", licence: { name: "An Example Licence", notice: "Shared under an example licence.", requests: "Ask the owner.", url: "https://example.com/licence" }, source: "Fugue" };

export const latest = (...items: readonly LatestItem[]): LatestAnswer => ({ ...FRAME, body: { cursor: "c1", items: [...items] } });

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
