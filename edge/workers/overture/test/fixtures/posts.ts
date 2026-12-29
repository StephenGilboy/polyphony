// A Post's own page and the list at /posts, as a visitor or an agent gets it (FUG-0010), composed
// from an answer handed in; test/compose/post.test.ts and posts.test.ts read
// them from a fake Cadence, under Counterpoint's own rules.
import type { ReadResult } from "@polyphony/counterpoint";
import type { ComposedPage } from "../../src/domain/compose/page.ts";
import { postSubject } from "../../src/domain/compose/post.ts";
import { postsSubject } from "../../src/domain/compose/posts.ts";
import { type SubjectInput, composeSubject } from "../../src/domain/compose/subject.ts";
import type { PageView } from "../../src/domain/home.ts";
import { POSTS_PATH, POSTS_PREFIX } from "../../src/domain/posts.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { NOW, pageInput, planned } from "./compose.ts";

export const SLUG = "a-first-post";
export const POST_PATH = `${POSTS_PREFIX}${SLUG}`;
const ORIGIN = "https://example.com";

const answered = { type: "answered", items: 1 } as const satisfies ReadResult;

export const composePost = (value: unknown, over: Partial<SubjectInput> = {}): ComposedPage =>
  composeSubject({ ...pageInput({ path: POST_PATH, outcomeOf: (i) => ({ type: i.read.type === "answered" ? "fresh" : "note" }) }), subject: postSubject(ORIGIN, SLUG, "Example Owner"), answer: planned([{ kind: "fugue.read", read: answered, value }]), ...over });

/** What the page is about, shown from a Copy made `age` seconds ago. */
export const fromCopy = (value: unknown, age: number, kind = "fugue.read"): Partial<SubjectInput> => ({
  answer: planned([{ kind, read: { type: "failed" } }]),
  copies: new Map([[`key-${kind}`, { madeAt: NOW - age, value }]]),
  outcomeOf: () => ({ type: "stale", age_seconds: age }),
});

/** Every link the site has once the reading pages are offered. */
export const OFFERED = { connectPage: false, statusPage: false, postsPage: true } as const;

export const composePosts = (value: unknown, over: Partial<SubjectInput> = {}): ComposedPage =>
  composeSubject({ ...pageInput({ path: POSTS_PATH, flags: OFFERED, outcomeOf: (i) => ({ type: i.read.type === "answered" ? "fresh" : "note" }) }), subject: postsSubject(ORIGIN, "Example Owner"), answer: planned([{ kind: "fugue.latest", read: answered, value }]), ...over });

function viewOf(p: ComposedPage): PageView {
  if (p.page === "not_found") throw new Error("not found");
  return p.view;
}

function shown(view: PageView) {
  const [page, twin] = [renderPage(view), renderMarkdownPage(view)];
  return { view, page, twin, main: /<main[^]*<\/main>/.exec(page)?.[0] ?? "", head: /<head>[^]*<\/head>/.exec(page)?.[0] ?? "" };
}

export const postView = (value: unknown, over: Partial<SubjectInput> = {}): PageView => viewOf(composePost(value, over));
export const postPage = (value: unknown, over: Partial<SubjectInput> = {}) => shown(postView(value, over));

export const postsView = (value: unknown, over: Partial<SubjectInput> = {}): PageView => viewOf(composePosts(value, over));
export const postsPage = (value: unknown, over: Partial<SubjectInput> = {}) => shown(postsView(value, over));
