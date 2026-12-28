// Serves the reading pages and their twins (FUG-0010, D-438): a Post's own
// page and the list of Posts. Each is one Panel read, for `fugue.read` with
// the Post's slug or for `fugue.latest`, and nothing else. They share the
// Copies, the deadlines and the Resting table of every page with an address.
import type { PageBlock, PanelArgs } from "@polyphony/counterpoint";
import type { PageInput } from "../../domain/compose/page.ts";
import { postSubject, subjectKind } from "../../domain/compose/post.ts";
import { postsSubject } from "../../domain/compose/posts.ts";
import { type Subject, composeSubject } from "../../domain/compose/subject.ts";
import { POSTS_PATH, POSTS_PREFIX } from "../../domain/posts.ts";
import { outcomesUnder } from "./outcomes.ts";
import { askPanels } from "./panels.ts";
import { type Asked, type PageDeps, type PageLog, type ServedPage, openVisit } from "./visit.ts";

export interface ReadingPage extends Asked {
  readonly frame: Pick<PageInput, "siteName" | "mcpUrl" | "accents" | "assets" | "flags">;
  /** The Owner's display name. */
  readonly ownerName: string;
}

export interface PostPage extends ReadingPage {
  /** In Fugue's form (slug.ts). */
  readonly slug: string;
}

/** The Post's page as a Response's parts, or null when there is no such Post for a visitor. */
export const servePost = (publicChat: unknown, page: PostPage, log: PageLog, deps: PageDeps = {}): Promise<ServedPage | null> =>
  serveSubject(publicChat, page, { path: `${POSTS_PREFIX}${page.slug}`, kind: "fugue.read", args: { slug: page.slug }, subject: postSubject(page.origin, page.slug, page.ownerName) }, log, deps);

/** The list of Posts as a Response's parts, or null when Cadence doesn't offer Fugue. */
export const servePosts = (publicChat: unknown, page: ReadingPage, log: PageLog, deps: PageDeps = {}): Promise<ServedPage | null> =>
  serveSubject(publicChat, page, { path: POSTS_PATH, kind: "fugue.latest", args: {}, subject: postsSubject(page.origin, page.ownerName) }, log, deps);

interface Read {
  readonly path: string;
  readonly kind: string;
  readonly args: PanelArgs;
  readonly subject: Subject;
}

async function serveSubject(publicChat: unknown, page: ReadingPage, { path, kind, args, subject }: Read, log: PageLog, deps: PageDeps): Promise<ServedPage | null> {
  const visit = openVisit(publicChat, "path", page, log, deps);
  const blocks: PageBlock[] = [{ type: "panel", kind, args }];
  const { read, copies, keep } = await askPanels(visit, { place: "path", tier: "public", kinds: new Map([[kind, subjectKind(subject.read)]]) }, JSON.stringify({ place: "path", blocks })).done;
  keep();
  const composed = composeSubject({ ...page.frame, origin: page.origin, path, subject, answer: read.answer, copies, outcomeOf: outcomesUnder(page.pages), now: Math.floor(visit.now() / 1000), tier: "public" });
  return composed.page === "not_found" ? null : visit.serve(composed, read.reason);
}
