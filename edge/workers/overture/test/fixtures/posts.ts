// A Post's own page, as a visitor or an agent gets it (FUG-0010), composed
// from an answer handed in; test/compose/post.test.ts reads it from a fake
// Cadence, under Counterpoint's own rules.
import type { ReadResult } from "@polyphony/counterpoint";
import type { ComposedPage } from "../../src/domain/compose/page.ts";
import { POSTS_PREFIX, postSubject } from "../../src/domain/compose/post.ts";
import { type SubjectInput, composeSubject } from "../../src/domain/compose/subject.ts";
import type { PageView } from "../../src/domain/home.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { NOW, pageInput, planned } from "./compose.ts";

export const SLUG = "a-first-post";
export const POST_PATH = `${POSTS_PREFIX}${SLUG}`;
const ORIGIN = "https://example.com";

const answered = { type: "answered", items: 1 } as const satisfies ReadResult;

export const composePost = (value: unknown, over: Partial<SubjectInput> = {}): ComposedPage =>
  composeSubject({ ...pageInput({ path: POST_PATH, outcomeOf: (i) => ({ type: i.read.type === "answered" ? "fresh" : "note" }) }), subject: postSubject(ORIGIN, SLUG), answer: planned([{ kind: "fugue.read", read: answered, value }]), ...over });

/** The Post shown from a Copy made `age` seconds ago. */
export const fromCopy = (value: unknown, age: number): Partial<SubjectInput> => ({
  answer: planned([{ kind: "fugue.read", read: { type: "failed" } }]),
  copies: new Map([["key-fugue.read", { madeAt: NOW - age, value }]]),
  outcomeOf: () => ({ type: "stale", age_seconds: age }),
});

export function postView(value: unknown, over: Partial<SubjectInput> = {}): PageView {
  const p = composePost(value, over);
  if (p.page === "not_found") throw new Error("not found");
  return p.view;
}

export function postPage(value: unknown, over: Partial<SubjectInput> = {}) {
  const view = postView(value, over);
  const [page, twin] = [renderPage(view), renderMarkdownPage(view)];
  return { view, page, twin, main: /<main[^]*<\/main>/.exec(page)?.[0] ?? "", head: /<head>[^]*<\/head>/.exec(page)?.[0] ?? "" };
}
